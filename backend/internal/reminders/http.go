package reminders

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Reminder struct {
	ID            uuid.UUID  `json:"id"`
	ApplicationID uuid.UUID  `json:"applicationId"`
	EventID       uuid.UUID  `json:"eventId"`
	LeadSeconds   int64      `json:"leadSeconds"`
	RemindAt      time.Time  `json:"remindAt"`
	Enabled       bool       `json:"enabled"`
	SentAt        *time.Time `json:"sentAt"`
	CreatedAt     time.Time  `json:"createdAt"`
	UpdatedAt     time.Time  `json:"updatedAt"`
}

type UpsertInput struct {
	EventID     uuid.UUID `json:"eventId"`
	LeadSeconds int64     `json:"leadSeconds"`
}

type PatchInput struct {
	LeadSeconds *int64 `json:"leadSeconds"`
	Enabled     *bool  `json:"enabled"`
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

const reminderSelect = `SELECT r.id, r.application_id, r.event_id, r.lead_seconds,
	e.occurred_at - r.lead_seconds * interval '1 second' AS remind_at,
	r.enabled, r.sent_at, r.created_at, r.updated_at
	FROM reminders r JOIN application_events e ON e.id = r.event_id`

func scanReminder(row pgx.Row) (Reminder, error) {
	var r Reminder
	err := row.Scan(&r.ID, &r.ApplicationID, &r.EventID, &r.LeadSeconds, &r.RemindAt, &r.Enabled, &r.SentAt, &r.CreatedAt, &r.UpdatedAt)
	return r, err
}

func validLead(seconds int64) error {
	if seconds < 0 || seconds > 6048000 {
		return httpx.BadRequest("invalid_lead_seconds", "leadSeconds must be between 0 and 6048000 (70 days)")
	}
	return nil
}

func (s *Service) Upsert(ctx context.Context, userID uuid.UUID, in UpsertInput) (Reminder, error) {
	if in.EventID == uuid.Nil {
		return Reminder{}, httpx.BadRequest("invalid_event_id", "eventId is required")
	}
	if err := validLead(in.LeadSeconds); err != nil {
		return Reminder{}, err
	}
	var id uuid.UUID
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Reminder{}, err
	}
	defer tx.Rollback(ctx)

	// Serialize with event type edits and terminal-state transitions through the parent lock.
	var appID uuid.UUID
	var typ string
	err = tx.QueryRow(ctx, `SELECT e.application_id, e.type
		FROM application_events e JOIN applications a ON a.id = e.application_id
		WHERE e.id = $1 AND a.user_id = $2 FOR UPDATE OF a`, in.EventID, userID).Scan(&appID, &typ)
	if errors.Is(err, pgx.ErrNoRows) {
		return Reminder{}, httpx.NotFound("event not found")
	}
	if err != nil {
		return Reminder{}, err
	}
	if typ != "INTERVIEW_SCHEDULED" {
		return Reminder{}, httpx.BadRequest("invalid_reminder_event", "reminders can only be set on INTERVIEW_SCHEDULED events")
	}
	now := time.Now().UTC()
	err = tx.QueryRow(ctx, `INSERT INTO reminders (id, user_id, application_id, event_id, lead_seconds, enabled, sent_at, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,TRUE,NULL,$6,$6)
		ON CONFLICT (user_id, event_id) DO UPDATE
		SET lead_seconds = EXCLUDED.lead_seconds, enabled = TRUE, sent_at = NULL, updated_at = EXCLUDED.updated_at
		RETURNING id`,
		uuid.New(), userID, appID, in.EventID, in.LeadSeconds, now).Scan(&id)
	if err != nil {
		return Reminder{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Reminder{}, err
	}
	return s.Get(ctx, userID, id)
}

func (s *Service) Get(ctx context.Context, userID, id uuid.UUID) (Reminder, error) {
	r, err := scanReminder(s.pool.QueryRow(ctx, reminderSelect+` WHERE r.id=$1 AND r.user_id=$2`, id, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Reminder{}, httpx.NotFound("reminder not found")
	}
	return r, err
}

func (s *Service) Update(ctx context.Context, userID, id uuid.UUID, in PatchInput) (Reminder, error) {
	current, err := s.Get(ctx, userID, id)
	if err != nil {
		return Reminder{}, err
	}
	lead, enabled := current.LeadSeconds, current.Enabled
	if in.LeadSeconds != nil {
		lead = *in.LeadSeconds
	}
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	if err := validLead(lead); err != nil {
		return Reminder{}, err
	}
	now := time.Now().UTC()
	resetSent := in.LeadSeconds != nil || (in.Enabled != nil && *in.Enabled && !current.Enabled)
	_, err = s.pool.Exec(ctx, `UPDATE reminders
		SET lead_seconds=$3, enabled=$4, sent_at = CASE WHEN $5 THEN NULL ELSE sent_at END, updated_at=$6
		WHERE id=$1 AND user_id=$2`, id, userID, lead, enabled, resetSent, now)
	if err != nil {
		return Reminder{}, err
	}
	return s.Get(ctx, userID, id)
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM reminders WHERE id=$1 AND user_id=$2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.NotFound("reminder not found")
	}
	return nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, cursor string, limit int) (httpx.Page[Reminder], error) {
	cur, err := httpx.ParseCursor(cursor)
	if err != nil {
		return httpx.Page[Reminder]{}, err
	}
	query := reminderSelect + ` WHERE r.user_id=$1`
	args := []any{userID}
	if cur.ID != uuid.Nil {
		args = append(args, cur.Time, cur.ID)
		p := len(args)
		query += ` AND (r.created_at < $` + strconv.Itoa(p-1) + ` OR (r.created_at = $` + strconv.Itoa(p-1) + ` AND r.id < $` + strconv.Itoa(p) + `))`
	}
	args = append(args, limit+1)
	rows, err := s.pool.Query(ctx, query+` ORDER BY r.created_at DESC, r.id DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return httpx.Page[Reminder]{}, err
	}
	defer rows.Close()
	items := make([]Reminder, 0)
	for rows.Next() {
		r, err := scanReminder(rows)
		if err != nil {
			return httpx.Page[Reminder]{}, err
		}
		items = append(items, r)
	}
	if err := rows.Err(); err != nil {
		return httpx.Page[Reminder]{}, err
	}
	page := httpx.Page[Reminder]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(httpx.Cursor{Time: last.CreatedAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

type HTTPHandler struct {
	service *Service
}

func NewHTTPHandler(service *Service) *HTTPHandler { return &HTTPHandler{service: service} }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.POST("/reminders", h.upsert)
	r.GET("/reminders", h.list)
	r.PATCH("/reminders/:reminderId", h.patch)
	r.DELETE("/reminders/:reminderId", h.delete)
}

func userFrom(c *gin.Context) (uuid.UUID, bool) {
	return httpx.UserIDFrom(c.Request.Context())
}

func (h *HTTPHandler) upsert(c *gin.Context) {
	uid, ok := userFrom(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	var in UpsertInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	r, err := h.service.Upsert(c.Request.Context(), uid, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, r)
}

func (h *HTTPHandler) list(c *gin.Context) {
	uid, ok := userFrom(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	page, err := h.service.List(c.Request.Context(), uid, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) patch(c *gin.Context) {
	uid, ok := userFrom(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "reminderId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in PatchInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	r, err := h.service.Update(c.Request.Context(), uid, id, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, r)
}

func (h *HTTPHandler) delete(c *gin.Context) {
	uid, ok := userFrom(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "reminderId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.service.Delete(c.Request.Context(), uid, id); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
