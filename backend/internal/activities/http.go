package activities

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Item struct {
	ID            string                  `json:"id"`
	Kind          string                  `json:"kind"`
	ApplicationID uuid.UUID               `json:"applicationId"`
	Company       string                  `json:"company"`
	OccurredAt    time.Time               `json:"occurredAt"`
	FromStatus    *applications.Status    `json:"fromStatus"`
	ToStatus      *applications.Status    `json:"toStatus"`
	EventType     *applications.EventType `json:"eventType"`
	Note          string                  `json:"note"`
}

type cursor struct {
	Time time.Time `json:"t"`
	ID   string    `json:"id"`
}

type HTTPHandler struct {
	pool *pgxpool.Pool
}

func NewHTTPHandler(pool *pgxpool.Pool) *HTTPHandler { return &HTTPHandler{pool: pool} }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/activities", h.list)
}

func (h *HTTPHandler) list(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	appID, err := httpx.OptionalUUIDQuery(c, "applicationId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var rawCur cursor
	if raw := c.Query("cursor"); raw != "" {
		if err := httpx.DecodeCursor(raw, &rawCur); err != nil || rawCur.ID == "" || rawCur.Time.IsZero() {
			httpx.Fail(c, httpx.BadRequest("invalid_cursor", "invalid activity cursor"))
			return
		}
	}
	page, err := h.query(c.Request.Context(), userID, appID, rawCur, limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) query(ctx context.Context, userID uuid.UUID, appID *uuid.UUID, cur cursor, limit int) (httpx.Page[Item], error) {
	if appID != nil {
		if err := httpx.RequireOwnedApplication(ctx, h.pool, userID, *appID); err != nil {
			return httpx.Page[Item]{}, err
		}
	}
	query := `WITH timeline AS (
		SELECT 's:' || h.id::text AS id, 'STATUS_CHANGE' AS kind, h.application_id, a.company,
		       h.changed_at AS occurred_at, h.from_status, h.to_status, NULL::text AS event_type, h.note
		FROM application_status_changes h JOIN applications a ON a.id = h.application_id
		WHERE a.user_id = $1 AND ($2::uuid IS NULL OR h.application_id = $2)
		UNION ALL
		SELECT 'e:' || e.id::text AS id, 'EVENT' AS kind, e.application_id, a.company,
		       e.occurred_at, NULL::text AS from_status, NULL::text AS to_status, e.type AS event_type, e.note
		FROM application_events e JOIN applications a ON a.id = e.application_id
		WHERE a.user_id = $1 AND ($2::uuid IS NULL OR e.application_id = $2)
	) SELECT id, kind, application_id, company, occurred_at, from_status, to_status, event_type, note
	FROM timeline WHERE 1=1`
	args := []any{userID, appID}
	if cur.ID != "" {
		args = append(args, cur.Time, cur.ID)
		query += ` AND (occurred_at < $3 OR (occurred_at = $3 AND id < $4))`
	}
	args = append(args, limit+1)
	query += ` ORDER BY occurred_at DESC, id DESC LIMIT $` + strconv.Itoa(len(args))

	rows, err := h.pool.Query(ctx, query, args...)
	if err != nil {
		return httpx.Page[Item]{}, err
	}
	defer rows.Close()
	items := make([]Item, 0)
	for rows.Next() {
		var it Item
		var from, to, ev *string
		if err := rows.Scan(&it.ID, &it.Kind, &it.ApplicationID, &it.Company, &it.OccurredAt, &from, &to, &ev, &it.Note); err != nil {
			return httpx.Page[Item]{}, err
		}
		if from != nil {
			s := applications.Status(*from)
			it.FromStatus = &s
		}
		if to != nil {
			s := applications.Status(*to)
			it.ToStatus = &s
		}
		if ev != nil {
			e := applications.EventType(*ev)
			it.EventType = &e
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return httpx.Page[Item]{}, err
	}
	page := httpx.Page[Item]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(cursor{Time: last.OccurredAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}
