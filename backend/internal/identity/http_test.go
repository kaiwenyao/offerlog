package identity

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestOriginCheck(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h, err := NewHTTPHandler(&Service{sessionTTL: time.Hour}, "https://offer.example.com", []string{"http://localhost:5173"})
	if err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	r.Use(h.OriginCheck())
	r.POST("/write", func(c *gin.Context) { c.Status(http.StatusOK) })

	cases := []struct {
		origin string
		want   int
	}{
		{"", http.StatusOK},
		{"https://offer.example.com", http.StatusOK},
		{"HTTP://LOCALHOST:5173", http.StatusOK},
		{"https://evil.example", http.StatusForbidden},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodPost, "/write", strings.NewReader(`{}`))
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Fatalf("origin %q: got %d, want %d", tc.origin, w.Code, tc.want)
		}
	}
}

func TestRequireAuthRejectsMissingCookie(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &HTTPHandler{}
	r := gin.New()
	r.GET("/private", h.RequireAuth(), func(c *gin.Context) { c.Status(http.StatusOK) })
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/private", nil))
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401", w.Code)
	}
}
