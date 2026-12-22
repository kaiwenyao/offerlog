package snippets

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Snippet struct {
	ID        uuid.UUID `json:"id"`
	Title     string    `json:"title"`
	Content   string    `json:"content"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type CreateInput struct {
	Title   string `json:"title"`
	Content string `json:"content"`
}

type PatchInput struct {
	Title   *string `json:"title"`
	Content *string `json:"content"`
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

const cols = `id, title, content, created_at, updated_at`

func scan(row pgx.Row) (Snippet, error) {
	var s Snippet
	err := row.Scan(&s.ID, &s.Title, &s.Content, &s.CreatedAt, &s.UpdatedAt)
	return s, err
}

func validate(title, content string) (string, error) {
	title = strings.TrimSpace(title)
	if title == "" || len([]rune(title)) > 200 {
		return "", httpx.BadRequest("invalid_title", "title must be between 1 and 200 characters")
	}
	if len([]rune(content)) > 100000 {
		return "", httpx.BadRequest("invalid_content", "content must not exceed 100000 characters")
	}
	return title, nil
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (Snippet, error) {
	title, err := validate(in.Title, in.Content)
	if err != nil {
		return Snippet{}, err
	}
	now := time.Now().UTC()
	out, err := scan(s.pool.QueryRow(ctx, `INSERT INTO snippets (id, user_id, title, content, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$5) RETURNING `+cols, uuid.New(), userID, title, in.Content, now))
	return out, err
}

func (s *Service) Get(ctx context.Context, userID, id uuid.UUID) (Snippet, error) {
	out, err := scan(s.pool.QueryRow(ctx, `SELECT `+cols+` FROM snippets WHERE id=$1 AND user_id=$2`, id, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Snippet{}, httpx.NotFound("snippet not found")
	}
	return out, err
}

func (s *Service) Update(ctx context.Context, userID, id uuid.UUID, in PatchInput) (Snippet, error) {
	cur, err := s.Get(ctx, userID, id)
	if err != nil {
		return Snippet{}, err
	}
	if in.Title != nil {
		cur.Title = *in.Title
	}
	if in.Content != nil {
		cur.Content = *in.Content
	}
	title, err := validate(cur.Title, cur.Content)
	if err != nil {
		return Snippet{}, err
	}
	out, err := scan(s.pool.QueryRow(ctx, `UPDATE snippets SET title=$3, content=$4, updated_at=$5
		WHERE id=$1 AND user_id=$2 RETURNING `+cols, id, userID, title, cur.Content, time.Now().UTC()))
	return out, err
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM snippets WHERE id=$1 AND user_id=$2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.NotFound("snippet not found")
	}
	return nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, rawCursor string, limit int) (httpx.Page[Snippet], error) {
	cur, err := httpx.ParseCursor(rawCursor)
	if err != nil {
		return httpx.Page[Snippet]{}, err
	}
	query := `SELECT ` + cols + ` FROM snippets WHERE user_id=$1`
	args := []any{userID}
	if cur.ID != uuid.Nil {
		args = append(args, cur.Time, cur.ID)
		p := len(args)
		query += ` AND (updated_at < $` + strconv.Itoa(p-1) + ` OR (updated_at = $` + strconv.Itoa(p-1) + ` AND id < $` + strconv.Itoa(p) + `))`
	}
	args = append(args, limit+1)
	rows, err := s.pool.Query(ctx, query+` ORDER BY updated_at DESC, id DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return httpx.Page[Snippet]{}, err
	}
	defer rows.Close()
	items := make([]Snippet, 0)
	for rows.Next() {
		sn, err := scan(rows)
		if err != nil {
			return httpx.Page[Snippet]{}, err
		}
		items = append(items, sn)
	}
	if err := rows.Err(); err != nil {
		return httpx.Page[Snippet]{}, err
	}
	page := httpx.Page[Snippet]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(httpx.Cursor{Time: last.UpdatedAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

type HTTPHandler struct {
	service *Service
}

func NewHTTPHandler(service *Service) *HTTPHandler { return &HTTPHandler{service: service} }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/snippets", h.list)
	r.POST("/snippets", h.create)
	r.GET("/snippets/:snippetId", h.get)
	r.PATCH("/snippets/:snippetId", h.patch)
	r.DELETE("/snippets/:snippetId", h.delete)
}

func (h *HTTPHandler) list(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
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

func (h *HTTPHandler) create(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	var in CreateInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.service.Create(c.Request.Context(), uid, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, out)
}

func (h *HTTPHandler) get(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "snippetId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.service.Get(c.Request.Context(), uid, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

func (h *HTTPHandler) patch(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "snippetId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in PatchInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	out, err := h.service.Update(c.Request.Context(), uid, id, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

func (h *HTTPHandler) delete(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	id, err := httpx.UUIDParam(c, "snippetId")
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
