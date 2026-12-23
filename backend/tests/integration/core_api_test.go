package integration_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"offerlog/backend/db"
	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/identity"
	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

type testClient struct {
	t         *testing.T
	base      string
	router    *gin.Engine
	cookies   map[string]*http.Cookie
	csrfToken string
}

func newCoreServer(t *testing.T) (*testClient, *testClient) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	gin.SetMode(gin.TestMode)
	ctx := t.Context()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	idSvc, err := identity.NewService(pool, identity.Config{CSRFSecret: "integration-csrf-secret", RegistrationOpen: true, SessionTTL: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	idHTTP, err := identity.NewHTTPHandler(idSvc, "http://testserver.local", nil)
	if err != nil {
		t.Fatal(err)
	}
	appSvc := applications.NewService(applications.NewRepository(pool))
	appHTTP := applications.NewHTTPHandler(appSvc)
	r := gin.New()
	r.Use(httpx.Recovery())
	api := r.Group("/api", idHTTP.OriginCheck())
	idHTTP.RegisterPublic(api)
	protected := api.Group("", idHTTP.RequireAuth())
	idHTTP.RegisterProtected(protected)
	appHTTP.Register(protected)
	return newTestClient(t, r), newTestClient(t, r)
}

func newTestClient(t *testing.T, r *gin.Engine) *testClient {
	return &testClient{t: t, base: "http://testserver.local", router: r, cookies: map[string]*http.Cookie{}}
}

func (c *testClient) do(method, path string, body any, csrf bool) *httptest.ResponseRecorder {
	c.t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			c.t.Fatal(err)
		}
		reader = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, c.base+path, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if method != http.MethodGet && method != http.MethodDelete && method != http.MethodHead {
		req.Header.Set("Origin", c.base)
	}
	for _, cookie := range c.cookies {
		req.AddCookie(cookie)
	}
	if csrf && c.csrfToken != "" {
		req.Header.Set("X-CSRF-Token", c.csrfToken)
	}
	w := httptest.NewRecorder()
	c.router.ServeHTTP(w, req)
	for _, cookie := range w.Result().Cookies() {
		if cookie.MaxAge < 0 {
			delete(c.cookies, cookie.Name)
		} else {
			c.cookies[cookie.Name] = cookie
		}
	}
	if w.Code >= 200 && w.Code < 300 && (path == "/api/auth/register" || path == "/api/auth/login" || path == "/api/me") {
		var resp struct {
			CSRFToken string `json:"csrfToken"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &resp)
		c.csrfToken = resp.CSRFToken
	}
	return w
}

func decodeMap(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatalf("invalid JSON %d %s: %v", w.Code, w.Body.String(), err)
	}
	return out
}

func TestCoreAPILifecycleIsolationAndCSRF(t *testing.T) {
	alice, bob := newCoreServer(t)
	stamp := time.Now().UTC().UnixNano()
	if w := alice.do("POST", "/api/auth/register", map[string]any{"email": fmt.Sprintf("alice-%d@example.com", stamp), "password": "correct-horse-1", "name": "Alice"}, false); w.Code != 201 {
		t.Fatalf("register alice: %d %s", w.Code, w.Body.String())
	}
	if w := bob.do("POST", "/api/auth/register", map[string]any{"email": fmt.Sprintf("bob-%d@example.com", stamp), "password": "correct-horse-2", "name": "Bob"}, false); w.Code != 201 {
		t.Fatalf("register bob: %d %s", w.Code, w.Body.String())
	}

	// Unauthenticated, missing CSRF, and spoofed Origin protections.
	anon := newTestClient(t, alice.router)
	if w := anon.do("GET", "/api/applications", nil, false); w.Code != 401 {
		t.Fatalf("anonymous list got %d", w.Code)
	}
	if w := alice.do("POST", "/api/applications", map[string]any{"company": "Acme", "position": "Go"}, false); w.Code != 403 {
		t.Fatalf("missing CSRF got %d: %s", w.Code, w.Body.String())
	}
	req := httptest.NewRequest("POST", alice.base+"/api/applications", bytes.NewBufferString(`{"company":"Evil","position":"X"}`))
	req.Header.Set("Origin", "https://evil.example")
	for _, cookie := range alice.cookies {
		req.AddCookie(cookie)
	}
	req.Header.Set("X-CSRF-Token", alice.csrfToken)
	w := httptest.NewRecorder()
	alice.router.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Fatalf("evil Origin got %d", w.Code)
	}

	// Client cannot choose initial status; normal PATCH cannot mutate status.
	w = alice.do("POST", "/api/applications", map[string]any{"company": "Acme", "position": "Go", "status": "OFFER"}, true)
	if w.Code != 400 {
		t.Fatalf("initial status override got %d", w.Code)
	}
	w = alice.do("POST", "/api/applications", map[string]any{"company": "Acme", "position": "Go Backend"}, true)
	if w.Code != 201 {
		t.Fatalf("create got %d: %s", w.Code, w.Body.String())
	}
	appID := decodeMap(t, w)["id"].(string)
	if decodeMap(t, w)["status"] != "APPLIED" {
		t.Fatalf("initial status not APPLIED: %s", w.Body.String())
	}
	if w := alice.do("PATCH", "/api/applications/"+appID, map[string]any{"status": "OFFER"}, true); w.Code != 400 {
		t.Fatalf("PATCH status got %d", w.Code)
	}
	if w := alice.do("GET", "/api/applications/"+appID, nil, false); w.Code != 200 {
		t.Fatalf("owner get got %d", w.Code)
	}
	// Bob gets 404 for every subresource.
	for _, path := range []string{
		"/api/applications/" + appID,
		"/api/applications/" + appID + "/status-history",
		"/api/applications/" + appID + "/events",
	} {
		if w := bob.do("GET", path, nil, false); w.Code != 404 {
			t.Fatalf("cross-user GET %s got %d", path, w.Code)
		}
	}
	if w := bob.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "APPLIED", "toStatus": "IN_PROGRESS"}, true); w.Code != 404 {
		t.Fatalf("cross-user transition got %d", w.Code)
	}

	// Full lifecycle: APPLIED -> IN_PROGRESS -> events -> OFFER -> reopen -> REJECTED.
	if w := alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "APPLIED", "toStatus": "OFFER"}, true); w.Code != 409 {
		t.Fatalf("invalid APPLIED->OFFER got %d", w.Code)
	}
	// Adding events while APPLIED is forbidden.
	now := time.Now().UTC()
	if w := alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": "OA_RECEIVED", "occurredAt": now.Add(-time.Minute).Format(time.RFC3339)}, true); w.Code != 409 {
		t.Fatalf("event while APPLIED got %d", w.Code)
	}
	if w := alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "APPLIED", "toStatus": "IN_PROGRESS"}, true); w.Code != 200 {
		t.Fatalf("to IN_PROGRESS got %d: %s", w.Code, w.Body.String())
	}
	future := now.Add(72 * time.Hour).Format(time.RFC3339)
	for _, tc := range []struct {
		typ  string
		at   string
		code int
	}{
		{"OA_RECEIVED", now.Add(-3 * time.Hour).Format(time.RFC3339), 201},
		{"OA_COMPLETED", now.Add(-2 * time.Hour).Format(time.RFC3339), 201},
		{"INTERVIEW_INVITED", now.Add(-time.Hour).Format(time.RFC3339), 201},
		{"INTERVIEW_SCHEDULED", future, 201},
		{"INTERVIEW_COMPLETED", now.Format(time.RFC3339), 201},
	} {
		w := alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": tc.typ, "occurredAt": tc.at}, true)
		if w.Code != tc.code {
			t.Fatalf("event %s got %d: %s", tc.typ, w.Code, w.Body.String())
		}
	}
	// Event creation does not move the state; explicit transition moves to OFFER.
	if w := alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "IN_PROGRESS", "toStatus": "OFFER", "note": "great news"}, true); w.Code != 200 {
		t.Fatalf("to OFFER got %d", w.Code)
	}
	// Reopen only accepts fromStatus + note.
	if w := alice.do("POST", "/api/applications/"+appID+"/reopen", map[string]any{"fromStatus": "OFFER", "toStatus": "APPLIED"}, true); w.Code != 400 {
		t.Fatalf("reopen with toStatus override got %d", w.Code)
	}
	if w := alice.do("POST", "/api/applications/"+appID+"/reopen", map[string]any{"fromStatus": "OFFER", "note": "offer rescinded"}, true); w.Code != 200 {
		t.Fatalf("reopen got %d", w.Code)
	}
	if w := alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "IN_PROGRESS", "toStatus": "REJECTED"}, true); w.Code != 200 {
		t.Fatalf("to REJECTED got %d", w.Code)
	}
	w = alice.do("GET", "/api/applications/"+appID+"/status-history", nil, false)
	if w.Code != 200 {
		t.Fatalf("history got %d", w.Code)
	}
	items := decodeMap(t, w)["items"].([]any)
	if len(items) != 5 {
		t.Fatalf("want 5 status history records, got %d: %s", len(items), w.Body.String())
	}

	// Logout invalidates server-side session and cookie.
	if w := alice.do("POST", "/api/auth/logout", nil, true); w.Code != 204 {
		t.Fatalf("logout got %d: %s", w.Code, w.Body.String())
	}
	if w := alice.do("GET", "/api/me", nil, false); w.Code != 401 {
		t.Fatalf("me after logout got %d", w.Code)
	}
}
