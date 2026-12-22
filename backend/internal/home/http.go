package home

import (
	"net/http"
	"time"

	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/calendar"
	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Response struct {
	StatusCounts        map[string]int             `json:"statusCounts"`
	UpcomingInterviews  []calendar.Item            `json:"upcomingInterviews"`
	RecentApplications  []applications.Application `json:"recentApplications"`
	UnreadNotifications int64                      `json:"unreadNotifications"`
}

type HTTPHandler struct {
	pool *pgxpool.Pool
	now  func() time.Time
}

func NewHTTPHandler(pool *pgxpool.Pool) *HTTPHandler {
	return &HTTPHandler{pool: pool, now: time.Now}
}

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/home", h.get)
}

func (h *HTTPHandler) get(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	ctx := c.Request.Context()
	out := Response{
		StatusCounts:       map[string]int{"APPLIED": 0, "IN_PROGRESS": 0, "REJECTED": 0, "OFFER": 0},
		UpcomingInterviews: make([]calendar.Item, 0),
		RecentApplications: make([]applications.Application, 0),
	}
	rows, err := h.pool.Query(ctx, `SELECT current_status, count(*) FROM applications WHERE user_id=$1 GROUP BY current_status`, userID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	for rows.Next() {
		var status string
		var count int
		if err := rows.Scan(&status, &count); err != nil {
			rows.Close()
			httpx.Fail(c, err)
			return
		}
		out.StatusCounts[status] = count
	}
	rows.Close()

	rows, err = h.pool.Query(ctx, `SELECT e.id, e.application_id, a.company, a.position, e.occurred_at, e.note
		FROM application_events e JOIN applications a ON a.id=e.application_id
		WHERE a.user_id=$1 AND e.type='INTERVIEW_SCHEDULED' AND e.occurred_at >= $2
		ORDER BY e.occurred_at ASC, e.id ASC LIMIT 10`, userID, h.now().UTC())
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	for rows.Next() {
		var item calendar.Item
		if err := rows.Scan(&item.EventID, &item.ApplicationID, &item.Company, &item.Position, &item.StartsAt, &item.Note); err != nil {
			rows.Close()
			httpx.Fail(c, err)
			return
		}
		item.Kind = "INTERVIEW_SCHEDULED"
		out.UpcomingInterviews = append(out.UpcomingInterviews, item)
	}
	rows.Close()

	rows, err = h.pool.Query(ctx, `SELECT id, company, position, job_url, job_description, notes, current_status, status_changed_at, created_at, updated_at
		FROM applications WHERE user_id=$1 ORDER BY updated_at DESC, id DESC LIMIT 10`, userID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	for rows.Next() {
		var app applications.Application
		if err := rows.Scan(&app.ID, &app.Company, &app.Position, &app.JobURL, &app.JobDescription, &app.Notes, &app.Status, &app.StatusChangedAt, &app.CreatedAt, &app.UpdatedAt); err != nil {
			rows.Close()
			httpx.Fail(c, err)
			return
		}
		out.RecentApplications = append(out.RecentApplications, app)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.pool.QueryRow(ctx, `SELECT count(*) FROM notifications WHERE user_id=$1 AND read_at IS NULL`, userID).Scan(&out.UnreadNotifications); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}
