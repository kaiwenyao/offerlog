package notifications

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

type Notification struct {
	ID            uuid.UUID  `json:"id"`
	ApplicationID uuid.UUID  `json:"applicationId"`
	ReminderID    *uuid.UUID `json:"reminderId"`
	Kind          string     `json:"kind"`
	Title         string     `json:"title"`
	Body          string     `json:"body"`
	ReadAt        *time.Time `json:"readAt"`
	CreatedAt     time.Time  `json:"createdAt"`
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

const cols = `id, application_id, reminder_id, kind, title, body, read_at, created_at`

func scan(row pgx.Row) (Notification, error) {
	var n Notification
	err := row.Scan(&n.ID, &n.ApplicationID, &n.ReminderID, &n.Kind, &n.Title, &n.Body, &n.ReadAt, &n.CreatedAt)
	return n, err
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, unreadOnly bool, cursor string, limit int) (httpx.Page[Notification], error) {
	cur, err := httpx.ParseCursor(cursor)
	if err != nil {
		return httpx.Page[Notification]{}, err
	}
	query := `SELECT ` + cols + ` FROM notifications WHERE user_id=$1`
	args := []any{userID}
	if unreadOnly {
		query += ` AND read_at IS NULL`
	}
	if cur.ID != uuid.Nil {
		args = append(args, cur.Time, cur.ID)
		p := len(args)
		query += ` AND (created_at < $` + strconv.Itoa(p-1) + ` OR (created_at = $` + strconv.Itoa(p-1) + ` AND id < $` + strconv.Itoa(p) + `))`
	}
	args = append(args, limit+1)
	rows, err := s.pool.Query(ctx, query+` ORDER BY created_at DESC, id DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return httpx.Page[Notification]{}, err
	}
	defer rows.Close()
	items := make([]Notification, 0)
	for rows.Next() {
		n, err := scan(rows)
		if err != nil {
			return httpx.Page[Notification]{}, err
		}
		items = append(items, n)
	}
	if err := rows.Err(); err != nil {
		return httpx.Page[Notification]{}, err
	}
	page := httpx.Page[Notification]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(httpx.Cursor{Time: last.CreatedAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

func (s *Service) MarkRead(ctx context.Context, userID, id uuid.UUID) (Notification, error) {
	n, err := scan(s.pool.QueryRow(ctx, `UPDATE notifications SET read_at = COALESCE(read_at, now())
		WHERE id=$1 AND user_id=$2 RETURNING `+cols, id, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Notification{}, httpx.NotFound("notification not found")
	}
	return n, err
}

func (s *Service) MarkAllRead(ctx context.Context, userID uuid.UUID) (int64, error) {
	tag, err := s.pool.Exec(ctx, `UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL`, userID)
	return tag.RowsAffected(), err
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM notifications WHERE id=$1 AND user_id=$2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.NotFound("notification not found")
	}
	return nil
}

type HTTPHandler struct {
	service *Service
}

func NewHTTPHandler(service *Service) *HTTPHandler { return &HTTPHandler{service: service} }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/notifications", h.list)
	r.POST("/notifications/:notificationId/read", h.read)
	r.POST("/notifications/read-all", h.readAll)
	r.DELETE("/notifications/:notificationId", h.delete)
}

func uid(c *gin.Context) (uuid.UUID, bool) { return httpx.UserIDFrom(c.Request.Context()) }

func (h *HTTPHandler) list(c *gin.Context) {
	userID, ok := uid(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	unread, _ := strconv.ParseBool(c.Query("unread"))
	page, err := h.service.List(c.Request.Context(), userID, unread, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) read(c *gin.Context) {
	userID, ok := uid(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "notificationId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	n, err := h.service.MarkRead(c.Request.Context(), userID, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, n)
}

func (h *HTTPHandler) readAll(c *gin.Context) {
	userID, ok := uid(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	n, err := h.service.MarkAllRead(c.Request.Context(), userID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"updated": n})
}

func (h *HTTPHandler) delete(c *gin.Context) {
	userID, ok := uid(c)
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "notificationId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.service.Delete(c.Request.Context(), userID, id); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
