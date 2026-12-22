package identity

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type HTTPHandler struct {
	service        *Service
	allowedOrigins map[string]bool
	sessionMaxAgeS int
}

func NewHTTPHandler(service *Service, publicBase string, extraAllowedOrigins []string) (*HTTPHandler, error) {
	allowed := map[string]bool{}
	for _, raw := range append([]string{publicBase}, extraAllowedOrigins...) {
		if strings.TrimSpace(raw) == "" {
			continue
		}
		origin, err := normalizeOrigin(raw)
		if err != nil {
			return nil, err
		}
		allowed[origin] = true
	}
	return &HTTPHandler{
		service:        service,
		allowedOrigins: allowed,
		sessionMaxAgeS: int(service.sessionTTL / time.Second),
	}, nil
}

func normalizeOrigin(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", httpx.BadRequest("invalid_origin", "invalid origin configuration")
	}
	return strings.ToLower(u.Scheme) + "://" + strings.ToLower(u.Host), nil
}

func (h *HTTPHandler) RegisterPublic(r *gin.RouterGroup) {
	r.POST("/auth/register", h.register)
	r.POST("/auth/login", h.login)
}

func (h *HTTPHandler) RegisterProtected(r *gin.RouterGroup) {
	r.GET("/me", h.me)
	r.POST("/auth/logout", h.logout)
}

func (h *HTTPHandler) OriginCheck() gin.HandlerFunc {
	return func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			c.Next()
			return
		}
		rawOrigin := c.GetHeader("Origin")
		if rawOrigin == "" {
			c.Next()
			return
		}
		origin, err := normalizeOrigin(rawOrigin)
		if err != nil || !h.allowedOrigins[origin] {
			httpx.Fail(c, httpx.Forbidden("origin_forbidden", "cross-origin request is not allowed"))
			c.Abort()
			return
		}
		c.Next()
	}
}

func (h *HTTPHandler) RequireAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		rawToken, err := c.Cookie(CookieName)
		if err != nil || rawToken == "" {
			httpx.Fail(c, httpx.Unauthorized("sign in required"))
			c.Abort()
			return
		}
		user, err := h.service.Authenticate(c.Request.Context(), rawToken)
		if err != nil {
			httpx.Fail(c, err)
			c.Abort()
			return
		}
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead && c.Request.Method != http.MethodOptions {
			if !h.service.verifyCSRF(rawToken, c.GetHeader(csrfHeader)) {
				httpx.Fail(c, httpx.Forbidden("csrf_invalid", "missing or invalid CSRF token"))
				c.Abort()
				return
			}
		}
		ctx := httpx.WithUserID(c.Request.Context(), user.ID)
		c.Request = c.Request.WithContext(ctx)
		c.Set("user", user)
		c.Next()
	}
}

func (h *HTTPHandler) setSessionCookie(c *gin.Context, rawToken string) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     CookieName,
		Value:    rawToken,
		Path:     "/",
		MaxAge:   h.sessionMaxAgeS,
		Expires:  time.Now().UTC().Add(time.Duration(h.sessionMaxAgeS) * time.Second),
		HttpOnly: true,
		Secure:   h.service.secureCookies,
		SameSite: http.SameSiteLaxMode,
	})
}

func (h *HTTPHandler) clearSessionCookie(c *gin.Context) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     CookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		Expires:  time.Unix(0, 0).UTC(),
		HttpOnly: true,
		Secure:   h.service.secureCookies,
		SameSite: http.SameSiteLaxMode,
	})
}

type credentialsRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	Name     string `json:"name"`
}

type authResponse struct {
	User      User   `json:"user"`
	CSRFToken string `json:"csrfToken"`
}

func (h *HTTPHandler) respondWithSession(c *gin.Context, status int, user User, rawToken string) {
	h.setSessionCookie(c, rawToken)
	c.JSON(status, authResponse{User: user, CSRFToken: h.service.CSRFToken(rawToken)})
}

func (h *HTTPHandler) register(c *gin.Context) {
	var req credentialsRequest
	if err := httpx.Decode(c, &req); err != nil {
		httpx.Fail(c, err)
		return
	}
	user, rawToken, err := h.service.Register(c.Request.Context(), req.Email, req.Password, req.Name)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Location", "/api/me")
	h.respondWithSession(c, http.StatusCreated, user, rawToken)
}

func (h *HTTPHandler) login(c *gin.Context) {
	var req credentialsRequest
	if err := httpx.Decode(c, &req); err != nil {
		httpx.Fail(c, err)
		return
	}
	user, rawToken, err := h.service.Login(c.Request.Context(), req.Email, req.Password)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	h.respondWithSession(c, http.StatusOK, user, rawToken)
}

func (h *HTTPHandler) logout(c *gin.Context) {
	rawToken, _ := c.Cookie(CookieName)
	if err := h.service.Logout(c.Request.Context(), rawToken); err != nil {
		httpx.Fail(c, err)
		return
	}
	h.clearSessionCookie(c)
	c.Status(http.StatusNoContent)
}

func (h *HTTPHandler) me(c *gin.Context) {
	user := c.MustGet("user").(User)
	rawToken, _ := c.Cookie(CookieName)
	c.JSON(http.StatusOK, authResponse{User: user, CSRFToken: h.service.CSRFToken(rawToken)})
}
