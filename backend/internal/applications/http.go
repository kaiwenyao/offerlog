package applications

import (
	"net/http"
	"strings"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type HTTPHandler struct {
	service *Service
}

func NewHTTPHandler(service *Service) *HTTPHandler {
	return &HTTPHandler{service: service}
}

func (h *HTTPHandler) Service() *Service { return h.service }

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.POST("/applications", h.create)
	r.GET("/applications", h.list)
	r.GET("/applications/:id", h.get)
	r.PATCH("/applications/:id", h.update)
	r.DELETE("/applications/:id", h.delete)
	r.POST("/applications/:id/transitions", h.transition)
	r.POST("/applications/:id/reopen", h.reopen)
	r.GET("/applications/:id/status-history", h.statusHistory)
	r.POST("/applications/:id/events", h.createEvent)
	r.GET("/applications/:id/events", h.listEvents)
	r.PATCH("/applications/:id/events/:eventId", h.updateEvent)
	r.DELETE("/applications/:id/events/:eventId", h.deleteEvent)
}

func requestUserID(c *gin.Context) (uuid.UUID, error) {
	id, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		return uuid.Nil, httpx.Unauthorized("sign in required")
	}
	return id, nil
}

func parseIDParam(c *gin.Context) (uuid.UUID, uuid.UUID, error) {
	userID, err := requestUserID(c)
	if err != nil {
		return uuid.Nil, uuid.Nil, err
	}
	appID, err := httpx.UUIDParam(c, "id")
	return userID, appID, err
}

func (h *HTTPHandler) create(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	var in CreateInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	app, err := h.service.Create(c.Request.Context(), userID, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Location", "/api/applications/"+app.ID.String())
	c.JSON(http.StatusCreated, app)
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
	var statuses []Status
	if raw, present := c.GetQuery("status"); present {
		parts := strings.Split(raw, ",")
		if raw == "" || strings.TrimSpace(raw) == "" {
			httpx.Fail(c, httpx.BadRequest("invalid_status", "status filter cannot be empty"))
			return
		}
		for _, part := range parts {
			st := Status(strings.TrimSpace(part))
			if !st.Valid() {
				httpx.Fail(c, httpx.BadRequest("invalid_status", "unknown status filter: "+part))
				return
			}
			statuses = append(statuses, st)
		}
	}
	page, err := h.service.List(c.Request.Context(), userID, statuses, nil, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) get(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	app, err := h.service.Get(c.Request.Context(), userID, appID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, app)
}

func (h *HTTPHandler) update(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in PatchInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	app, err := h.service.Update(c.Request.Context(), userID, appID, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, app)
}

func (h *HTTPHandler) delete(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.service.Delete(c.Request.Context(), userID, appID); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (h *HTTPHandler) transition(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in TransitionInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	app, err := h.service.Transition(c.Request.Context(), userID, appID, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, app)
}

func (h *HTTPHandler) reopen(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in ReopenInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	app, err := h.service.Reopen(c.Request.Context(), userID, appID, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, app)
}

func (h *HTTPHandler) statusHistory(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	page, err := h.service.StatusHistory(c.Request.Context(), userID, appID, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) createEvent(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in CreateEventInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	ev, err := h.service.CreateEvent(c.Request.Context(), userID, appID, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Location", "/api/applications/"+appID.String()+"/events/"+ev.ID.String())
	c.JSON(http.StatusCreated, ev)
}

func (h *HTTPHandler) listEvents(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	page, err := h.service.Events(c.Request.Context(), userID, appID, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) updateEvent(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	eventID, err := httpx.UUIDParam(c, "eventId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var in PatchEventInput
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	ev, err := h.service.UpdateEvent(c.Request.Context(), userID, appID, eventID, in)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, ev)
}

func (h *HTTPHandler) deleteEvent(c *gin.Context) {
	userID, appID, err := parseIDParam(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	eventID, err := httpx.UUIDParam(c, "eventId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.service.DeleteEvent(c.Request.Context(), userID, appID, eventID); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
