package views

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type SavedView struct {
	ID         uuid.UUID                `json:"id"`
	Name       string                   `json:"name"`
	Statuses   []applications.Status    `json:"statuses"`
	EventTypes []applications.EventType `json:"eventTypes"`
	CreatedAt  time.Time                `json:"createdAt"`
	UpdatedAt  time.Time                `json:"updatedAt"`
}

type CreateInput struct {
	Name       string                    `json:"name"`
	Statuses   *[]applications.Status    `json:"statuses"`
	EventTypes *[]applications.EventType `json:"eventTypes"`
}

type PatchInput struct {
	Name       *string                   `json:"name"`
	Statuses   *[]applications.Status    `json:"statuses"`
	EventTypes *[]applications.EventType `json:"eventTypes"`
}

type Service struct {
	pool   *pgxpool.Pool
	appSvc *applications.Service
}

func NewService(pool *pgxpool.Pool, appSvc *applications.Service) *Service {
	return &Service{pool: pool, appSvc: appSvc}
}

func normalizeName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 120 {
		return "", httpx.BadRequest("invalid_name", "view name must be between 1 and 120 characters")
	}
	return name, nil
}

func normalizeStatuses(in []applications.Status) ([]applications.Status, error) {
	seen := map[applications.Status]bool{}
	out := make([]applications.Status, 0, len(in))
	for _, st := range in {
		if !st.Valid() {
			return nil, httpx.BadRequest("invalid_status", "saved view contains an unknown status")
		}
		if !seen[st] {
			seen[st] = true
			out = append(out, st)
		}
	}
	return out, nil
}

func normalizeEventTypes(in []applications.EventType) ([]applications.EventType, error) {
	seen := map[applications.EventType]bool{}
	out := make([]applications.EventType, 0, len(in))
	for _, typ := range in {
		if !typ.Valid() {
			return nil, httpx.BadRequest("invalid_event_type", "saved view contains an unknown event type")
		}
		if !seen[typ] {
			seen[typ] = true
			out = append(out, typ)
		}
	}
	return out, nil
}

func statusStrings(in []applications.Status) []string {
	out := make([]string, len(in))
	for i, v := range in {
		out[i] = string(v)
	}
	return out
}

func typeStrings(in []applications.EventType) []string {
	out := make([]string, len(in))
	for i, v := range in {
		out[i] = string(v)
	}
	return out
}

func scan(row pgx.Row) (SavedView, error) {
	var v SavedView
	var ss, ts []string
	if err := row.Scan(&v.ID, &v.Name, &ss, &ts, &v.CreatedAt, &v.UpdatedAt); err != nil {
		return SavedView{}, err
	}
	v.Statuses = make([]applications.Status, len(ss))
	for i, s := range ss {
		v.Statuses[i] = applications.Status(s)
	}
	v.EventTypes = make([]applications.EventType, len(ts))
	for i, t := range ts {
		v.EventTypes[i] = applications.EventType(t)
	}
	return v, nil
}

const cols = `id, name, statuses, event_types, created_at, updated_at`

func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (SavedView, error) {
	if in.Statuses == nil || in.EventTypes == nil {
		return SavedView{}, httpx.BadRequest("missing_filters", "statuses and eventTypes arrays are required (use [] for no filter)")
	}
	name, err := normalizeName(in.Name)
	if err != nil {
		return SavedView{}, err
	}
	statuses, err := normalizeStatuses(*in.Statuses)
	if err != nil {
		return SavedView{}, err
	}
	types, err := normalizeEventTypes(*in.EventTypes)
	if err != nil {
		return SavedView{}, err
	}
	now := time.Now().UTC()
	v, err := scan(s.pool.QueryRow(ctx, `INSERT INTO saved_views (id, user_id, name, statuses, event_types, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING `+cols, uuid.New(), userID, name, statusStrings(statuses), typeStrings(types), now))
	if httpx.IsSQLState(err, "23505") {
		return SavedView{}, httpx.Conflict("duplicate_view_name", "a saved view with this name already exists")
	}
	return v, err
}

func (s *Service) Get(ctx context.Context, userID, id uuid.UUID) (SavedView, error) {
	v, err := scan(s.pool.QueryRow(ctx, `SELECT `+cols+` FROM saved_views WHERE id=$1 AND user_id=$2`, id, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return SavedView{}, httpx.NotFound("view not found")
	}
	return v, err
}

func (s *Service) Update(ctx context.Context, userID, id uuid.UUID, in PatchInput) (SavedView, error) {
	cur, err := s.Get(ctx, userID, id)
	if err != nil {
		return SavedView{}, err
	}
	if in.Name != nil {
		cur.Name = *in.Name
	}
	if in.Statuses != nil {
		cur.Statuses = *in.Statuses
	}
	if in.EventTypes != nil {
		cur.EventTypes = *in.EventTypes
	}
	name, err := normalizeName(cur.Name)
	if err != nil {
		return SavedView{}, err
	}
	statuses, err := normalizeStatuses(cur.Statuses)
	if err != nil {
		return SavedView{}, err
	}
	types, err := normalizeEventTypes(cur.EventTypes)
	if err != nil {
		return SavedView{}, err
	}
	v, err := scan(s.pool.QueryRow(ctx, `UPDATE saved_views SET name=$3, statuses=$4, event_types=$5, updated_at=$6
		WHERE id=$1 AND user_id=$2 RETURNING `+cols, id, userID, name, statusStrings(statuses), typeStrings(types), time.Now().UTC()))
	if httpx.IsSQLState(err, "23505") {
		return SavedView{}, httpx.Conflict("duplicate_view_name", "a saved view with this name already exists")
	}
	return v, err
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM saved_views WHERE id=$1 AND user_id=$2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return httpx.NotFound("view not found")
	}
	return nil
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, rawCursor string, limit int) (httpx.Page[SavedView], error) {
	cur, err := httpx.ParseCursor(rawCursor)
	if err != nil {
		return httpx.Page[SavedView]{}, err
	}
	query := `SELECT ` + cols + ` FROM saved_views WHERE user_id=$1`
	args := []any{userID}
	if cur.ID != uuid.Nil {
		args = append(args, cur.Time, cur.ID)
		p := len(args)
		query += ` AND (created_at < $` + strconv.Itoa(p-1) + ` OR (created_at = $` + strconv.Itoa(p-1) + ` AND id < $` + strconv.Itoa(p) + `))`
	}
	args = append(args, limit+1)
	rows, err := s.pool.Query(ctx, query+` ORDER BY created_at DESC, id DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return httpx.Page[SavedView]{}, err
	}
	defer rows.Close()
	items := make([]SavedView, 0)
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return httpx.Page[SavedView]{}, err
		}
		items = append(items, v)
	}
	if err := rows.Err(); err != nil {
		return httpx.Page[SavedView]{}, err
	}
	page := httpx.Page[SavedView]{Items: items}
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
	r.GET("/views", h.list)
	r.POST("/views", h.create)
	r.GET("/views/:viewId", h.get)
	r.PATCH("/views/:viewId", h.patch)
	r.DELETE("/views/:viewId", h.delete)
	r.GET("/views/:viewId/applications", h.applications)
}

func viewParams(c *gin.Context) (uuid.UUID, uuid.UUID, error) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		return uuid.Nil, uuid.Nil, httpx.Unauthorized("sign in required")
	}
	id, err := httpx.UUIDParam(c, "viewId")
	return uid, id, err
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
	v, err := h.service.Create(c.Request.Context(), uid, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, v)
}

func (h *HTTPHandler) get(c *gin.Context) {
	uid, id, err := viewParams(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	v, err := h.service.Get(c.Request.Context(), uid, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

func (h *HTTPHandler) patch(c *gin.Context) {
	uid, id, err := viewParams(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in PatchInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	v, err := h.service.Update(c.Request.Context(), uid, id, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

func (h *HTTPHandler) delete(c *gin.Context) {
	uid, id, err := viewParams(c)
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

func (h *HTTPHandler) applications(c *gin.Context) {
	uid, id, err := viewParams(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	v, err := h.service.Get(c.Request.Context(), uid, id)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	page, err := h.service.appSvc.List(c.Request.Context(), uid, v.Statuses, v.EventTypes, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}
