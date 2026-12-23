package calendar

import (
	"context"
	"net/http"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Item struct {
	EventID       uuid.UUID `json:"eventId"`
	ApplicationID uuid.UUID `json:"applicationId"`
	Company       string    `json:"company"`
	Position      string    `json:"position"`
	StartsAt      time.Time `json:"startsAt"`
	Note          string    `json:"note"`
	Kind          string    `json:"kind"`
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

func (s *Service) Range(ctx context.Context, userID uuid.UUID, from, to time.Time, limit int) ([]Item, error) {
	if limit <= 0 || limit > 1000 {
		limit = 1000
	}
	rows, err := s.pool.Query(ctx, `SELECT e.id, e.application_id, a.company, a.position, e.occurred_at, e.note
		FROM application_events e
		JOIN applications a ON a.id = e.application_id
		WHERE a.user_id = $1 AND e.type = 'INTERVIEW_SCHEDULED'
		  AND e.occurred_at >= $2 AND e.occurred_at < $3
		ORDER BY e.occurred_at ASC, e.id ASC LIMIT $4`, userID, from, to, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Item, 0)
	for rows.Next() {
		var item Item
		if err := rows.Scan(&item.EventID, &item.ApplicationID, &item.Company, &item.Position, &item.StartsAt, &item.Note); err != nil {
			return nil, err
		}
		item.Kind = "INTERVIEW_SCHEDULED"
		items = append(items, item)
	}
	return items, rows.Err()
}

type HTTPHandler struct {
	service *Service
	now     func() time.Time
}

func NewHTTPHandler(service *Service) *HTTPHandler {
	return &HTTPHandler{service: service, now: time.Now}
}

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/calendar", h.get)
}

func (h *HTTPHandler) get(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	now := h.now().UTC()
	from, to := now.AddDate(0, 0, -30), now.AddDate(0, 0, 180)
	if raw := c.Query("from"); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			httpx.Fail(c, httpx.BadRequest("invalid_time_range", "from must be RFC3339"))
			return
		}
		from = parsed
	}
	if raw := c.Query("to"); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			httpx.Fail(c, httpx.BadRequest("invalid_time_range", "to must be RFC3339"))
			return
		}
		to = parsed
	}
	if !from.Before(to) || to.Sub(from) > 3*365*24*time.Hour {
		httpx.Fail(c, httpx.BadRequest("invalid_time_range", "calendar range must be positive and at most 3 years"))
		return
	}
	items, err := h.service.Range(c.Request.Context(), userID, from, to, 1000)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}
