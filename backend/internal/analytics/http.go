package analytics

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

type TransitionCount struct {
	FromStatus string `json:"fromStatus"`
	ToStatus   string `json:"toStatus"`
	Count      int    `json:"count"`
}

type DailyCount struct {
	Date  string `json:"date"`
	Count int    `json:"count"`
}

type Response struct {
	CurrentCounts map[string]int    `json:"currentCounts"`
	ReachedCounts map[string]int    `json:"reachedCounts"`
	Transitions   []TransitionCount `json:"transitions"`
	EventCounts   map[string]int    `json:"eventCounts"`
	DailyActivity []DailyCount      `json:"dailyActivity"`
}

type HTTPHandler struct {
	pool            *pgxpool.Pool
	defaultTimezone string
	now             func() time.Time
}

func NewHTTPHandler(pool *pgxpool.Pool, defaultTimezone string) *HTTPHandler {
	if _, err := time.LoadLocation(defaultTimezone); err != nil {
		defaultTimezone = "UTC"
	}
	return &HTTPHandler{pool: pool, defaultTimezone: defaultTimezone, now: time.Now}
}

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/analytics", h.get)
}

func statusCounts() map[string]int {
	return map[string]int{"APPLIED": 0, "IN_PROGRESS": 0, "REJECTED": 0, "OFFER": 0}
}

func (h *HTTPHandler) get(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	days := 90
	if raw := c.Query("days"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 365 {
			httpx.Fail(c, httpx.BadRequest("invalid_days", "days must be between 1 and 365"))
			return
		}
		days = n
	}
	ctx := c.Request.Context()
	timezone := h.defaultTimezone
	var savedTZ string
	err := h.pool.QueryRow(ctx, `SELECT timezone FROM user_preferences WHERE user_id=$1`, userID).Scan(&savedTZ)
	if err == nil && savedTZ != "" {
		timezone = savedTZ
	} else if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		httpx.Fail(c, err)
		return
	}
	loc, err := time.LoadLocation(timezone)
	if err != nil {
		loc = time.UTC
	}

	localNow := h.now().In(loc)
	start := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), 0, 0, 0, 0, loc).AddDate(0, 0, -(days - 1))
	end := start.AddDate(0, 0, days)
	out := Response{
		CurrentCounts: statusCounts(), ReachedCounts: statusCounts(),
		Transitions:   make([]TransitionCount, 0),
		EventCounts:   map[string]int{"OA_RECEIVED": 0, "OA_COMPLETED": 0, "INTERVIEW_INVITED": 0, "INTERVIEW_SCHEDULED": 0, "INTERVIEW_COMPLETED": 0},
		DailyActivity: make([]DailyCount, days),
	}
	dayIndex := make(map[string]int, days)
	for i := 0; i < days; i++ {
		date := start.AddDate(0, 0, i).Format("2006-01-02")
		out.DailyActivity[i].Date = date
		dayIndex[date] = i
	}

	if err := h.eachCount(ctx, `SELECT current_status, count(*) FROM applications WHERE user_id=$1 GROUP BY current_status`, userID, out.CurrentCounts); err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.eachCount(ctx, `SELECT h.to_status, count(DISTINCT h.application_id)
		FROM application_status_changes h JOIN applications a ON a.id=h.application_id
		WHERE a.user_id=$1 GROUP BY h.to_status`, userID, out.ReachedCounts); err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.eachCount(ctx, `SELECT e.type, count(*) FROM application_events e JOIN applications a ON a.id=e.application_id
		WHERE a.user_id=$1 GROUP BY e.type`, userID, out.EventCounts); err != nil {
		httpx.Fail(c, err)
		return
	}

	rows, err := h.pool.Query(ctx, `SELECT h.from_status, h.to_status, count(*)
		FROM application_status_changes h JOIN applications a ON a.id=h.application_id
		WHERE a.user_id=$1 AND h.from_status IS NOT NULL
		GROUP BY h.from_status, h.to_status ORDER BY h.from_status, h.to_status`, userID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	for rows.Next() {
		var t TransitionCount
		if err := rows.Scan(&t.FromStatus, &t.ToStatus, &t.Count); err != nil {
			rows.Close()
			httpx.Fail(c, err)
			return
		}
		out.Transitions = append(out.Transitions, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}

	rows, err = h.pool.Query(ctx, `SELECT h.changed_at FROM application_status_changes h JOIN applications a ON a.id=h.application_id
		WHERE a.user_id=$1 AND h.changed_at >= $2 AND h.changed_at < $3
		UNION ALL
		SELECT e.occurred_at FROM application_events e JOIN applications a ON a.id=e.application_id
		WHERE a.user_id=$1 AND e.occurred_at >= $2 AND e.occurred_at < $3`, userID, start.UTC(), end.UTC())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	for rows.Next() {
		var ts time.Time
		if err := rows.Scan(&ts); err != nil {
			rows.Close()
			httpx.Fail(c, err)
			return
		}
		if idx, ok := dayIndex[ts.In(loc).Format("2006-01-02")]; ok {
			out.DailyActivity[idx].Count++
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

func (h *HTTPHandler) eachCount(ctx context.Context, query string, userID uuid.UUID, dst map[string]int) error {
	rows, err := h.pool.Query(ctx, query, userID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		var v int
		if err := rows.Scan(&k, &v); err != nil {
			return err
		}
		dst[k] = v
	}
	return rows.Err()
}
