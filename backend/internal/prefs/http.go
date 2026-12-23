package prefs

import (
	"context"
	"errors"
	"net/http"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Preferences struct {
	Timezone                   string    `json:"timezone"`
	DefaultReminderLeadSeconds int64     `json:"defaultReminderLeadSeconds"`
	UpdatedAt                  time.Time `json:"updatedAt"`
}

type PatchInput struct {
	Timezone                   *string `json:"timezone"`
	DefaultReminderLeadSeconds *int64  `json:"defaultReminderLeadSeconds"`
}

type Service struct {
	pool            *pgxpool.Pool
	defaultTimezone string
}

func NewService(pool *pgxpool.Pool, defaultTimezone string) *Service {
	if _, err := time.LoadLocation(defaultTimezone); err != nil {
		defaultTimezone = "UTC"
	}
	return &Service{pool: pool, defaultTimezone: defaultTimezone}
}

func (s *Service) Get(ctx context.Context, userID uuid.UUID) (Preferences, error) {
	var p Preferences
	err := s.pool.QueryRow(ctx, `SELECT timezone, default_reminder_lead_seconds, updated_at FROM user_preferences WHERE user_id=$1`, userID).
		Scan(&p.Timezone, &p.DefaultReminderLeadSeconds, &p.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		_, err = s.pool.Exec(ctx, `INSERT INTO user_preferences (user_id, timezone, default_reminder_lead_seconds, updated_at)
			VALUES ($1,$2,86400,$3) ON CONFLICT (user_id) DO NOTHING`, userID, s.defaultTimezone, time.Now().UTC())
		if err != nil {
			return Preferences{}, err
		}
		return s.Get(ctx, userID)
	}
	return p, err
}

func (s *Service) Update(ctx context.Context, userID uuid.UUID, in PatchInput) (Preferences, error) {
	cur, err := s.Get(ctx, userID)
	if err != nil {
		return Preferences{}, err
	}
	if in.Timezone != nil {
		if _, err := time.LoadLocation(*in.Timezone); err != nil || len(*in.Timezone) > 100 {
			return Preferences{}, httpx.BadRequest("invalid_timezone", "timezone must be a valid IANA timezone name")
		}
		cur.Timezone = *in.Timezone
	}
	if in.DefaultReminderLeadSeconds != nil {
		if *in.DefaultReminderLeadSeconds < 0 || *in.DefaultReminderLeadSeconds > 6048000 {
			return Preferences{}, httpx.BadRequest("invalid_lead_seconds", "defaultReminderLeadSeconds must be between 0 and 6048000")
		}
		cur.DefaultReminderLeadSeconds = *in.DefaultReminderLeadSeconds
	}
	err = s.pool.QueryRow(ctx, `INSERT INTO user_preferences (user_id, timezone, default_reminder_lead_seconds, updated_at)
		VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE
		SET timezone=EXCLUDED.timezone, default_reminder_lead_seconds=EXCLUDED.default_reminder_lead_seconds, updated_at=EXCLUDED.updated_at
		RETURNING updated_at`, userID, cur.Timezone, cur.DefaultReminderLeadSeconds, time.Now().UTC()).Scan(&cur.UpdatedAt)
	return cur, err
}

type HTTPHandler struct {
	service *Service
}

func NewHTTPHandler(service *Service) *HTTPHandler { return &HTTPHandler{service: service} }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/preferences", h.get)
	r.PATCH("/preferences", h.patch)
}

func (h *HTTPHandler) get(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	p, err := h.service.Get(c.Request.Context(), uid)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, p)
}

func (h *HTTPHandler) patch(c *gin.Context) {
	uid, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	var in PatchInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	p, err := h.service.Update(c.Request.Context(), uid, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, p)
}
