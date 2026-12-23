package search

import (
	"net/http"
	"strconv"
	"strings"

	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type HTTPHandler struct {
	pool *pgxpool.Pool
}

func NewHTTPHandler(pool *pgxpool.Pool) *HTTPHandler { return &HTTPHandler{pool: pool} }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/search", h.search)
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func (h *HTTPHandler) search(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	q := strings.TrimSpace(c.Query("q"))
	if q == "" || len([]rune(q)) > 200 {
		httpx.Fail(c, httpx.BadRequest("invalid_query", "q must be between 1 and 200 characters"))
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	cur, err := httpx.ParseCursor(c.Query("cursor"))
	if err != nil {
		httpx.Fail(c, err)
		return
	}

	pattern := "%" + likeEscaper.Replace(q) + "%"
	query := `SELECT id, company, position, job_url, job_description, notes, current_status, status_changed_at, created_at, updated_at
		FROM applications
		WHERE user_id = $1 AND (
			company ILIKE $2 ESCAPE '\' OR position ILIKE $2 ESCAPE '\' OR notes ILIKE $2 ESCAPE '\' OR job_description ILIKE $2 ESCAPE '\'
			OR EXISTS (SELECT 1 FROM application_events e WHERE e.application_id = applications.id AND e.note ILIKE $2 ESCAPE '\')
		)`
	args := []any{userID, pattern}
	if raw, present := c.GetQuery("status"); present {
		parts := strings.Split(raw, ",")
		statuses := make([]string, 0, len(parts))
		for _, p := range parts {
			st := applications.Status(strings.TrimSpace(p))
			if !st.Valid() {
				httpx.Fail(c, httpx.BadRequest("invalid_status", "unknown status filter"))
				return
			}
			statuses = append(statuses, string(st))
		}
		args = append(args, statuses)
		query += ` AND current_status = ANY($` + strconv.Itoa(len(args)) + `::text[])`
	}
	if cur.ID != uuid.Nil {
		args = append(args, cur.Time, cur.ID)
		p := len(args)
		query += ` AND (created_at < $` + strconv.Itoa(p-1) + ` OR (created_at = $` + strconv.Itoa(p-1) + ` AND id < $` + strconv.Itoa(p) + `))`
	}
	args = append(args, limit+1)
	query += ` ORDER BY created_at DESC, id DESC LIMIT $` + strconv.Itoa(len(args))

	rows, err := h.pool.Query(c.Request.Context(), query, args...)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	defer rows.Close()
	items := make([]applications.Application, 0)
	for rows.Next() {
		var a applications.Application
		if err := rows.Scan(&a.ID, &a.Company, &a.Position, &a.JobURL, &a.JobDescription, &a.Notes, &a.Status, &a.StatusChangedAt, &a.CreatedAt, &a.UpdatedAt); err != nil {
			httpx.Fail(c, err)
			return
		}
		items = append(items, a)
	}
	if err := rows.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	page := httpx.Page[applications.Application]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(httpx.Cursor{Time: last.CreatedAt, ID: last.ID})
		page.NextCursor = &next
	}
	c.JSON(http.StatusOK, page)
}
