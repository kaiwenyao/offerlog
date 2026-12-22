package integration_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/bootstrap"

	"github.com/google/uuid"
)

type systemFixture struct {
	t   *testing.T
	app *bootstrap.App
}

func newSystemFixture(t *testing.T, mutate func(*bootstrap.Config)) *systemFixture {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	cfg := bootstrap.Config{
		DatabaseURL: dsn, HTTPAddr: "127.0.0.1:0", PublicBase: "http://testserver.local",
		AppTimezone: "UTC", CSRFSecret: "system-integration-csrf-secret-0123456789",
		RegistrationOpen: true, SessionTTL: 2 * time.Hour, ObjectStoreProvider: "local",
		ObjectStoreLocalDir: t.TempDir(), MaxFileBytes: 20 << 20, FileQuotaBytes: 100 << 20,
		WorkerInterval: time.Hour,
	}
	if mutate != nil {
		mutate(&cfg)
	}
	app, err := bootstrap.New(t.Context(), cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("bootstrap.New: %v", err)
	}
	t.Cleanup(app.Close)
	return &systemFixture{t: t, app: app}
}

func registerClient(t *testing.T, f *systemFixture, prefix string) *testClient {
	t.Helper()
	c := newTestClient(t, f.app.Router)
	email := fmt.Sprintf("%s-%d-%s@example.com", prefix, time.Now().UnixNano(), uuid.NewString()[:8])
	w := c.do("POST", "/api/auth/register", map[string]any{
		"email": email, "password": "integration-password-123", "name": prefix,
	}, false)
	if w.Code != 201 {
		t.Fatalf("register %s: %d %s", prefix, w.Code, w.Body.String())
	}
	return c
}

func createAppAt(t *testing.T, c *testClient, status applications.Status) map[string]any {
	t.Helper()
	w := c.do("POST", "/api/applications", map[string]any{
		"company": "Fixture " + string(status) + "-" + uuid.NewString()[:6], "position": "Engineer",
	}, true)
	if w.Code != 201 {
		t.Fatalf("create app: %d %s", w.Code, w.Body.String())
	}
	app := decodeMap(t, w)
	id := app["id"].(string)
	move := func(from, to applications.Status) {
		w := c.do("POST", "/api/applications/"+id+"/transitions", map[string]any{
			"fromStatus": string(from), "toStatus": string(to),
		}, true)
		if w.Code != 200 {
			t.Fatalf("fixture transition %s->%s: %d %s", from, to, w.Code, w.Body.String())
		}
	}
	switch status {
	case applications.StatusApplied:
	case applications.StatusInProgress:
		move(applications.StatusApplied, applications.StatusInProgress)
	case applications.StatusRejected:
		move(applications.StatusApplied, applications.StatusRejected)
	case applications.StatusOffer:
		move(applications.StatusApplied, applications.StatusInProgress)
		move(applications.StatusInProgress, applications.StatusOffer)
	default:
		t.Fatalf("unsupported fixture status %s", status)
	}
	return app
}

func strField(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}

func TestStateMachineCrossProductAndAddTransitionRace(t *testing.T) {
	f := newSystemFixture(t, nil)
	c := registerClient(t, f, "matrix")
	statuses := []applications.Status{applications.StatusApplied, applications.StatusInProgress, applications.StatusRejected, applications.StatusOffer}

	for _, from := range statuses {
		for _, to := range statuses {
			app := createAppAt(t, c, from)
			id := app["id"].(string)
			w := c.do("POST", "/api/applications/"+id+"/transitions", map[string]any{
				"fromStatus": string(from), "toStatus": string(to),
			}, true)
			want := 409
			if applications.CanTransition(from, to) {
				want = 200
			}
			if w.Code != want {
				t.Fatalf("transition %s -> %s got %d, want %d: %s", from, to, w.Code, want, w.Body.String())
			}
			if want == 200 && decodeMap(t, w)["status"] != string(to) {
				t.Fatalf("transition response has wrong status: %s", w.Body.String())
			}

			// Reopen is a separate explicit endpoint and never reaches APPLIED/OFFER.
			reopenApp := createAppAt(t, c, from)
			rw := c.do("POST", "/api/applications/"+reopenApp["id"].(string)+"/reopen", map[string]any{
				"fromStatus": string(from),
			}, true)
			wantReopen := 409
			if applications.CanReopen(from, applications.StatusInProgress) {
				wantReopen = 200
			}
			if rw.Code != wantReopen {
				t.Fatalf("reopen from %s got %d, want %d: %s", from, rw.Code, wantReopen, rw.Body.String())
			}
			if wantReopen == 200 && decodeMap(t, rw)["status"] != "IN_PROGRESS" {
				t.Fatalf("reopen did not land on IN_PROGRESS: %s", rw.Body.String())
			}
		}
	}
	if w := c.do("POST", "/api/applications", map[string]any{
		"company": "A", "position": "P", "currentStatus": "OFFER",
	}, true); w.Code != 400 {
		t.Fatalf("currentStatus override got %d", w.Code)
	}

	// Race event creation against terminal transition. Any event that commits must
	// have been linearized before the terminal transition's status_changed_at.
	const appCount = 12
	type outcome struct {
		created   bool
		errCode   int
		createdAt time.Time
	}
	for i := 0; i < appCount; i++ {
		appID := strField(createAppAt(t, c, applications.StatusInProgress), "id")
		var wg sync.WaitGroup
		outcomes := make(chan outcome, 5)
		transitionDone := make(chan int, 1)
		wg.Add(1)
		go func() {
			defer wg.Done()
			w := c.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{
				"fromStatus": "IN_PROGRESS", "toStatus": "REJECTED",
			}, true)
			transitionDone <- w.Code
		}()
		for j := 0; j < 5; j++ {
			wg.Add(1)
			go func(j int) {
				defer wg.Done()
				w := c.do("POST", "/api/applications/"+appID+"/events", map[string]any{
					"type": "OA_RECEIVED", "occurredAt": time.Now().UTC().Add(-time.Duration(j+1) * time.Minute).Format(time.RFC3339),
				}, true)
				var ev applications.Event
				_ = json.Unmarshal(w.Body.Bytes(), &ev)
				outcomes <- outcome{created: w.Code == 201, errCode: w.Code, createdAt: ev.CreatedAt}
			}(j)
		}
		wg.Wait()
		close(outcomes)
		if code := <-transitionDone; code != 200 {
			t.Fatalf("terminal transition failed with %d", code)
		}

		final := decodeMap(t, c.do("GET", "/api/applications/"+appID, nil, false))
		if final["status"] != "REJECTED" {
			t.Fatalf("race left status %v", final["status"])
		}
		changedAt, _ := time.Parse(time.RFC3339Nano, strField(final, "statusChangedAt"))
		createdCount := 0
		for o := range outcomes {
			if o.created {
				createdCount++
				if o.createdAt.After(changedAt) {
					t.Fatalf("event committed after terminal transition: createdAt=%s statusChangedAt=%s", o.createdAt, changedAt)
				}
			} else if o.errCode != 409 {
				t.Fatalf("unexpected concurrent outcome status %d", o.errCode)
			}
		}
		w := c.do("GET", "/api/applications/"+appID+"/events?limit=100", nil, false)
		events := decodeMap(t, w)["items"].([]any)
		if len(events) != createdCount {
			t.Fatalf("stored %d events, got %d successful create responses", len(events), createdCount)
		}
		// Adding after terminal is deterministically rejected.
		if w := c.do("POST", "/api/applications/"+appID+"/events", map[string]any{
			"type": "OA_RECEIVED", "occurredAt": time.Now().UTC().Add(-time.Minute).Format(time.RFC3339),
		}, true); w.Code != 409 {
			t.Fatalf("post-terminal event got %d", w.Code)
		}
	}
}

func TestEventPaginationHistoryReadOnlyAndIsolation(t *testing.T) {
	f := newSystemFixture(t, nil)
	alice := registerClient(t, f, "alice")
	bob := registerClient(t, f, "bob")
	app := createAppAt(t, alice, applications.StatusInProgress)
	appID := strField(app, "id")
	baseTime := time.Now().UTC().Add(-2 * time.Hour).Truncate(time.Second)

	expected := make([]applications.Event, 0, 37)
	for i := 0; i < 37; i++ {
		typ := applications.AllEventTypes[i%len(applications.AllEventTypes)]
		at := baseTime.Add(-time.Duration((i*17)%23) * time.Minute)
		if typ == applications.EventInterviewScheduled && at.After(time.Now().UTC()) {
			at = time.Now().UTC().Add(time.Duration(i+1) * time.Minute)
		}
		w := alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{
			"type": string(typ), "occurredAt": at.Format(time.RFC3339Nano), "note": fmt.Sprintf("event-%d", i),
		}, true)
		if w.Code != 201 {
			t.Fatalf("create event %d: %d %s", i, w.Code, w.Body.String())
		}
		var ev applications.Event
		if err := json.Unmarshal(w.Body.Bytes(), &ev); err != nil {
			t.Fatal(err)
		}
		expected = append(expected, ev)
	}
	sort.Slice(expected, func(i, j int) bool {
		if expected[i].OccurredAt.Equal(expected[j].OccurredAt) {
			return expected[i].ID.String() < expected[j].ID.String()
		}
		return expected[i].OccurredAt.Before(expected[j].OccurredAt)
	})

	var paged []applications.Event
	cursor := ""
	pages := 0
	for {
		pages++
		if pages > 20 {
			t.Fatal("pagination did not terminate")
		}
		w := alice.do("GET", "/api/applications/"+appID+"/events?limit=7&cursor="+url.QueryEscape(cursor), nil, false)
		if w.Code != 200 {
			t.Fatalf("list page: %d %s", w.Code, w.Body.String())
		}
		var page struct {
			Items      []applications.Event `json:"items"`
			NextCursor *string              `json:"nextCursor"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil {
			t.Fatal(err)
		}
		paged = append(paged, page.Items...)
		if page.NextCursor == nil {
			break
		}
		cursor = *page.NextCursor
	}
	if len(paged) != len(expected) {
		t.Fatalf("paged count %d != %d", len(paged), len(expected))
	}
	for i := range expected {
		if paged[i].ID != expected[i].ID {
			t.Fatalf("order mismatch at %d: got %s want %s", i, paged[i].ID, expected[i].ID)
		}
	}

	// Cross-user reads and writes are 404 across nested resources.
	nested := []struct {
		method, path string
		body         map[string]any
	}{
		{"GET", "/api/applications/" + appID, nil},
		{"PATCH", "/api/applications/" + appID, map[string]any{"notes": "stolen"}},
		{"DELETE", "/api/applications/" + appID, nil},
		{"POST", "/api/applications/" + appID + "/transitions", map[string]any{"fromStatus": "IN_PROGRESS", "toStatus": "OFFER"}},
		{"POST", "/api/applications/" + appID + "/reopen", map[string]any{"fromStatus": "OFFER"}},
		{"GET", "/api/applications/" + appID + "/status-history", nil},
		{"GET", "/api/applications/" + appID + "/events", nil},
		{"POST", "/api/applications/" + appID + "/events", map[string]any{"type": "OA_RECEIVED", "occurredAt": baseTime.Format(time.RFC3339Nano)}},
		{"PATCH", "/api/applications/" + appID + "/events/" + paged[0].ID.String(), map[string]any{"note": "stolen"}},
		{"DELETE", "/api/applications/" + appID + "/events/" + paged[0].ID.String(), nil},
	}
	for _, tc := range nested {
		w := bob.do(tc.method, tc.path, tc.body, true)
		if w.Code != 404 {
			t.Fatalf("cross-user %s %s got %d (%s)", tc.method, tc.path, w.Code, w.Body.String())
		}
	}

	// Terminal state blocks creation, permits corrections without state/history change.
	if w := alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{
		"fromStatus": "IN_PROGRESS", "toStatus": "REJECTED",
	}, true); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	histBefore := alice.do("GET", "/api/applications/"+appID+"/status-history", nil, false).Body.String()
	terminalChangedAt := decodeMap(t, alice.do("GET", "/api/applications/"+appID, nil, false))["statusChangedAt"]
	target := paged[0]
	note := "corrected after rejection"
	if w := alice.do("PATCH", "/api/applications/"+appID+"/events/"+target.ID.String(), map[string]any{
		"note": note,
	}, true); w.Code != 200 {
		t.Fatalf("edit terminal event: %d %s", w.Code, w.Body.String())
	}
	if w := alice.do("DELETE", "/api/applications/"+appID+"/events/"+paged[1].ID.String(), nil, true); w.Code != 204 {
		t.Fatalf("delete terminal event: %d", w.Code)
	}
	after := decodeMap(t, alice.do("GET", "/api/applications/"+appID, nil, false))
	if after["status"] != "REJECTED" || after["statusChangedAt"] != terminalChangedAt {
		t.Fatalf("event edit/delete changed status or statusChangedAt: %v", after)
	}
	histAfter := alice.do("GET", "/api/applications/"+appID+"/status-history", nil, false).Body.String()
	if histBefore != histAfter {
		t.Fatalf("history changed during event edit/delete:\nbefore=%s\nafter=%s", histBefore, histAfter)
	}
	for _, method := range []string{"PUT", "PATCH", "DELETE", "POST"} {
		if w := alice.do(method, "/api/applications/"+appID+"/status-history", map[string]any{}, true); w.Code != 404 && w.Code != 405 {
			t.Fatalf("history route should not allow %s, got %d", method, w.Code)
		}
	}
}

func uploadBytes(c *testClient, path, filename, contentType string, data []byte) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	h := textproto.MIMEHeader{}
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, filename))
	h.Set("Content-Type", contentType)
	part, err := mw.CreatePart(h)
	if err != nil {
		panic(err)
	}
	_, _ = part.Write(data)
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, c.base+path, &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Origin", c.base)
	req.Header.Set("X-CSRF-Token", c.csrfToken)
	for _, cookie := range c.cookies {
		req.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	c.router.ServeHTTP(w, req)
	return w
}

func TestPeripheralModulesWorkerAndIsolation(t *testing.T) {
	f := newSystemFixture(t, nil)
	alice := registerClient(t, f, "periph-a")
	bob := registerClient(t, f, "periph-b")
	app := createAppAt(t, alice, applications.StatusInProgress)
	appID := strField(app, "id")
	now := time.Now().UTC()
	past := now.Add(-2 * time.Hour).Format(time.RFC3339)
	future := now.Add(2 * time.Hour).Format(time.RFC3339)

	oared := alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": "OA_RECEIVED", "occurredAt": past}, true)
	oaID := strField(decodeMap(t, oared), "id")
	invited := alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": "INTERVIEW_INVITED", "occurredAt": past}, true)
	_ = invited
	completedEv := decodeMap(t, alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": "INTERVIEW_COMPLETED", "occurredAt": past}, true))
	scheduledEv := decodeMap(t, alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": "INTERVIEW_SCHEDULED", "occurredAt": future}, true))
	scheduledID := strField(scheduledEv, "id")

	// Calendar only includes INTERVIEW_SCHEDULED.
	cal := decodeMap(t, alice.do("GET", "/api/calendar", nil, false))["items"].([]any)
	if len(cal) != 1 || strField(cal[0].(map[string]any), "eventId") != scheduledID {
		t.Fatalf("calendar returned wrong items: %v", cal)
	}
	if strField(completedEv, "id") == strField(cal[0].(map[string]any), "eventId") {
		t.Fatal("completed interview appeared in calendar")
	}

	// Reminders only allowed on INTERVIEW_SCHEDULED; repeated upsert is one reminder.
	if w := alice.do("POST", "/api/reminders", map[string]any{"eventId": oaID, "leadSeconds": 60}, true); w.Code != 400 {
		t.Fatalf("OA reminder got %d", w.Code)
	}
	for i := 0; i < 2; i++ {
		if w := alice.do("POST", "/api/reminders", map[string]any{"eventId": scheduledID, "leadSeconds": 3 * 3600}, true); w.Code != 200 {
			t.Fatalf("upsert reminder: %d %s", w.Code, w.Body.String())
		}
	}
	rems := decodeMap(t, alice.do("GET", "/api/reminders", nil, false))["items"].([]any)
	if len(rems) != 1 {
		t.Fatalf("upsert created duplicate reminders: %v", rems)
	}
	remBefore := rems[0].(map[string]any)
	beforeRemindAt, _ := time.Parse(time.RFC3339Nano, strField(remBefore, "remindAt"))

	// Concurrent workers produce exactly one notification, then never duplicate it.
	var wg sync.WaitGroup
	createdCh := make(chan int, 6)
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			n, err := f.app.Worker.ProcessOnce(context.Background())
			if err != nil {
				t.Errorf("ProcessOnce: %v", err)
			}
			createdCh <- n
		}()
	}
	wg.Wait()
	close(createdCh)
	totalCreated := 0
	for n := range createdCh {
		totalCreated += n
	}
	if totalCreated != 1 {
		t.Fatalf("concurrent workers created %d notifications, want 1", totalCreated)
	}
	if n, err := f.app.Worker.ProcessOnce(context.Background()); err != nil || n != 0 {
		t.Fatalf("second pass created %d, err %v", n, err)
	}
	notifs := decodeMap(t, alice.do("GET", "/api/notifications?unread=true", nil, false))["items"].([]any)
	if len(notifs) != 1 {
		t.Fatalf("want 1 unread notification, got %d", len(notifs))
	}
	notifID := strField(notifs[0].(map[string]any), "id")
	if w := bob.do("POST", "/api/notifications/"+notifID+"/read", map[string]any{}, true); w.Code != 404 {
		t.Fatalf("bob read alice notification got %d", w.Code)
	}
	if w := alice.do("POST", "/api/notifications/read-all", map[string]any{}, true); w.Code != 200 {
		t.Fatalf("read all got %d", w.Code)
	}
	if n, _ := f.app.Worker.ProcessOnce(context.Background()); n != 0 {
		t.Fatalf("sent reminder re-sent %d notifications", n)
	}

	// Editing scheduled time shifts remindAt and re-arms; changing type removes reminder.
	newFuture := time.Now().UTC().Add(150 * time.Minute).Format(time.RFC3339)
	if w := alice.do("PATCH", "/api/applications/"+appID+"/events/"+scheduledID, map[string]any{"occurredAt": newFuture}, true); w.Code != 200 {
		t.Fatalf("patch scheduled event: %d %s", w.Code, w.Body.String())
	}
	remsAfterEdit := decodeMap(t, alice.do("GET", "/api/reminders", nil, false))["items"].([]any)
	if len(remsAfterEdit) != 1 {
		t.Fatalf("reminder lost after time edit: %v", remsAfterEdit)
	}
	remEdited := remsAfterEdit[0].(map[string]any)
	afterRemindAt, _ := time.Parse(time.RFC3339Nano, strField(remEdited, "remindAt"))
	if diff := afterRemindAt.Sub(beforeRemindAt); diff < 29*time.Minute || diff > 31*time.Minute {
		t.Fatalf("remindAt shift = %v, want 30m", diff)
	}
	if remEdited["sentAt"] != nil {
		t.Fatalf("sentAt not reset after schedule edit: %v", remEdited)
	}
	if n, err := f.app.Worker.ProcessOnce(context.Background()); err != nil || n != 1 {
		t.Fatalf("expected 1 notification after schedule shift, got %d %v", n, err)
	}
	if w := alice.do("PATCH", "/api/applications/"+appID+"/events/"+scheduledID, map[string]any{
		"type": "INTERVIEW_INVITED", "occurredAt": time.Now().UTC().Add(-time.Minute).Format(time.RFC3339),
	}, true); w.Code != 200 {
		t.Fatalf("change event type: %d %s", w.Code, w.Body.String())
	}
	if items := decodeMap(t, alice.do("GET", "/api/reminders", nil, false))["items"].([]any); len(items) != 0 {
		t.Fatalf("reminder not deleted after event type change: %v", items)
	}
	if items := decodeMap(t, alice.do("GET", "/api/calendar", nil, false))["items"].([]any); len(items) != 0 {
		t.Fatalf("calendar still contains non-scheduled event: %v", items)
	}

	// Files validation, isolation, download, and object cleanup on app deletion.
	if w := uploadBytes(alice, "/api/applications/"+appID+"/files", "malware.exe", "application/octet-stream", []byte("MZbinary")); w.Code != 400 {
		t.Fatalf("exe upload got %d", w.Code)
	}
	pdfData := []byte("%PDF-1.4\n% test resume content\n")
	up := uploadBytes(alice, "/api/applications/"+appID+"/files", "resume.pdf", "application/pdf", pdfData)
	if up.Code != 201 {
		t.Fatalf("upload pdf: %d %s", up.Code, up.Body.String())
	}
	fileID := strField(decodeMap(t, up), "id")
	for _, method := range []string{"GET", "DELETE"} {
		for _, p := range []string{"/api/files/" + fileID, "/api/files/" + fileID + "/download"} {
			if method == "DELETE" && strings.HasSuffix(p, "/download") {
				continue
			}
			if w := bob.do(method, p, nil, true); w.Code != 404 {
				t.Fatalf("bob %s %s got %d", method, p, w.Code)
			}
		}
	}
	download := alice.do("GET", "/api/files/"+fileID+"/download", nil, false)
	if download.Code != 200 || !bytes.Equal(download.Body.Bytes(), pdfData) || !strings.Contains(download.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("download mismatch: %d %q", download.Code, download.Body.Bytes())
	}
	// Inline preview endpoint: safe MIME, inline disposition, Range support, isolation.
	pv := alice.do("GET", "/api/files/"+fileID+"/preview", nil, false)
	if pv.Code != 200 || !strings.HasPrefix(pv.Header().Get("Content-Disposition"), "inline") || !strings.HasPrefix(pv.Header().Get("Content-Type"), "application/pdf") || !bytes.Equal(pv.Body.Bytes(), pdfData) {
		t.Fatalf("PDF preview wrong: %d headers=%v bodyLen=%d", pv.Code, pv.Header(), pv.Body.Len())
	}
	rangeReq := httptest.NewRequest(http.MethodGet, alice.base+"/api/files/"+fileID+"/preview", nil)
	rangeReq.Header.Set("Range", "bytes=0-4")
	for _, cookie := range alice.cookies {
		rangeReq.AddCookie(cookie)
	}
	rangeW := httptest.NewRecorder()
	f.app.Router.ServeHTTP(rangeW, rangeReq)
	if rangeW.Code != 206 || rangeW.Body.String() != "%PDF-" {
		t.Fatalf("PDF preview Range failed: %d %q", rangeW.Code, rangeW.Body.String())
	}
	if w := bob.do("GET", "/api/files/"+fileID+"/preview", nil, false); w.Code != 404 {
		t.Fatalf("cross-user preview got %d, want 404", w.Code)
	}

	txtUp := uploadBytes(alice, "/api/applications/"+appID+"/files", "preview-note.txt", "text/plain", []byte("<b>plain text preview</b>"))
	if txtUp.Code != 201 {
		t.Fatalf("txt upload: %d %s", txtUp.Code, txtUp.Body.String())
	}
	txtID := strField(decodeMap(t, txtUp), "id")
	txtPv := alice.do("GET", "/api/files/"+txtID+"/preview", nil, false)
	if txtPv.Code != 200 || txtPv.Header().Get("Content-Type") != "text/plain; charset=utf-8" || !strings.HasPrefix(txtPv.Header().Get("Content-Disposition"), "inline") {
		t.Fatalf("txt preview wrong: %d %s", txtPv.Code, txtPv.Header().Get("Content-Type"))
	}

	docUp := uploadBytes(alice, "/api/applications/"+appID+"/files", "legacy.doc", "application/msword", []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3})
	if docUp.Code != 201 {
		t.Fatalf("doc upload: %d %s", docUp.Code, docUp.Body.String())
	}
	docID := strField(decodeMap(t, docUp), "id")
	if w := alice.do("GET", "/api/files/"+docID+"/preview", nil, false); w.Code != 400 {
		t.Fatalf("doc inline preview should return 400 preview_not_supported, got %d", w.Code)
	}
	if w := alice.do("DELETE", "/api/files/"+docID, nil, true); w.Code != 204 {
		t.Fatalf("cleanup doc attachment: %d", w.Code)
	}

	var objectKey string
	if err := f.app.Pool.QueryRow(context.Background(), `SELECT object_key FROM attachments WHERE id=$1`, fileID).Scan(&objectKey); err != nil {
		t.Fatal(err)
	}
	if _, err := f.app.Store.Get(context.Background(), objectKey); err != nil {
		t.Fatalf("stored object missing before app delete: %v", err)
	}
	if w := alice.do("DELETE", "/api/applications/"+appID, nil, true); w.Code != 204 {
		t.Fatalf("delete app: %d %s", w.Code, w.Body.String())
	}
	if rc, err := f.app.Store.Get(context.Background(), objectKey); err == nil {
		rc.Close()
		t.Fatal("application delete left owned object behind")
	}
}

func TestWorkerLongCompanyNameDoesNotBlockOtherUsers(t *testing.T) {
	f := newSystemFixture(t, nil)
	alice := registerClient(t, f, "longname")
	bob := registerClient(t, f, "normalname")
	start := time.Now().UTC().Add(2 * time.Hour).Format(time.RFC3339)
	for _, tc := range []struct {
		c       *testClient
		company string
	}{{alice, strings.Repeat("司", 300)}, {bob, "Normal Co"}} {
		app := createAppAt(t, tc.c, applications.StatusInProgress)
		path := "/api/applications/" + strField(app, "id")
		if w := tc.c.do("PATCH", path, map[string]any{"company": tc.company}, true); w.Code != 200 {
			t.Fatalf("rename: %d %s", w.Code, w.Body.String())
		}
		ev := decodeMap(t, tc.c.do("POST", path+"/events", map[string]any{"type": "INTERVIEW_SCHEDULED", "occurredAt": start}, true))
		if w := tc.c.do("POST", "/api/reminders", map[string]any{"eventId": strField(ev, "id"), "leadSeconds": 3 * 3600}, true); w.Code != 200 {
			t.Fatalf("reminder: %d %s", w.Code, w.Body.String())
		}
	}
	if _, err := f.app.Worker.ProcessOnce(context.Background()); err != nil {
		t.Fatalf("ProcessOnce: %v", err)
	}
	for _, c := range []*testClient{alice, bob} {
		items := decodeMap(t, c.do("GET", "/api/notifications", nil, false))["items"].([]any)
		if len(items) != 1 {
			t.Fatalf("want 1 notification, got %d", len(items))
		}
		if n := len([]rune(strField(items[0].(map[string]any), "title"))); n > 300 {
			t.Fatalf("title has %d characters", n)
		}
	}
}

func TestAnalyticsViewsPreferencesSnippetsAndJD(t *testing.T) {
	f := newSystemFixture(t, nil)
	alice := registerClient(t, f, "analytics-a")
	bob := registerClient(t, f, "analytics-b")
	app := createAppAt(t, alice, applications.StatusInProgress)
	appID := strField(app, "id")
	past := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)
	alice.do("POST", "/api/applications/"+appID+"/events", map[string]any{"type": "OA_RECEIVED", "occurredAt": past}, true)
	alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "IN_PROGRESS", "toStatus": "OFFER"}, true)
	alice.do("POST", "/api/applications/"+appID+"/reopen", map[string]any{"fromStatus": "OFFER"}, true)
	alice.do("POST", "/api/applications/"+appID+"/transitions", map[string]any{"fromStatus": "IN_PROGRESS", "toStatus": "REJECTED"}, true)

	home := decodeMap(t, alice.do("GET", "/api/home", nil, false))
	counts := home["statusCounts"].(map[string]any)
	sum := 0
	for _, v := range counts {
		sum += int(v.(float64))
	}
	if sum != 1 || int(counts["REJECTED"].(float64)) != 1 {
		t.Fatalf("unexpected home counts after reopen+reject: %v", counts)
	}

	stats := decodeMap(t, alice.do("GET", "/api/analytics?days=14", nil, false))
	cur, reached := stats["currentCounts"].(map[string]any), stats["reachedCounts"].(map[string]any)
	if int(cur["OFFER"].(float64)) != 0 || int(reached["OFFER"].(float64)) != 1 || int(reached["REJECTED"].(float64)) != 1 || int(reached["APPLIED"].(float64)) != 1 {
		t.Fatalf("reached stage stats wrong: current=%v reached=%v", cur, reached)
	}
	if len(stats["dailyActivity"].([]any)) != 14 {
		t.Fatalf("dailyActivity length wrong: %v", stats["dailyActivity"])
	}

	mkView := func(body map[string]any) *httptest.ResponseRecorder {
		return alice.do("POST", "/api/views", body, true)
	}
	curOffer := mkView(map[string]any{"name": "currently offer", "statuses": []string{"OFFER"}, "eventTypes": []string{}})
	if curOffer.Code != 201 {
		t.Fatal(curOffer.Body.String())
	}
	idCur := strField(decodeMap(t, curOffer), "id")
	if items := decodeMap(t, alice.do("GET", "/api/views/"+idCur+"/applications", nil, false))["items"].([]any); len(items) != 0 {
		t.Fatalf("current-status view matched reopened+rejected app: %v", items)
	}
	histOffer := mkView(map[string]any{"name": "never had OA, rejected only", "statuses": []string{"REJECTED"}, "eventTypes": []string{"OA_RECEIVED"}})
	if histOffer.Code != 201 {
		t.Fatal(histOffer.Body.String())
	}
	idHist := strField(decodeMap(t, histOffer), "id")
	if items := decodeMap(t, alice.do("GET", "/api/views/"+idHist+"/applications", nil, false))["items"].([]any); len(items) != 1 {
		t.Fatalf("status+event filter should match 1 app: %v", items)
	}
	for _, p := range []string{"/api/views/" + idHist, "/api/views/" + idHist + "/applications"} {
		if w := bob.do("GET", p, nil, false); w.Code != 404 {
			t.Fatalf("bob view get %s got %d", p, w.Code)
		}
	}
	if w := bob.do("PATCH", "/api/views/"+idHist, map[string]any{"name": "stolen"}, true); w.Code != 404 {
		t.Fatalf("bob view patch got %d", w.Code)
	}

	// Preferences are per-user.
	if w := alice.do("PATCH", "/api/preferences", map[string]any{"timezone": "Asia/Shanghai"}, true); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	bobPrefs := decodeMap(t, bob.do("GET", "/api/preferences", nil, false))
	if bobPrefs["timezone"] == "Asia/Shanghai" {
		t.Fatal("preferences leaked between users")
	}

	// Snippets CRUD + ownership.
	sn := decodeMap(t, alice.do("POST", "/api/snippets", map[string]any{"title": "Cover", "content": "Draft"}, true))
	snID := strField(sn, "id")
	if w := bob.do("GET", "/api/snippets/"+snID, nil, false); w.Code != 404 {
		t.Fatalf("bob snippet get got %d", w.Code)
	}
	if w := alice.do("PATCH", "/api/snippets/"+snID, map[string]any{"content": "Final"}, true); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w := alice.do("DELETE", "/api/snippets/"+snID, nil, true); w.Code != 204 {
		t.Fatal(w.Code)
	}

	// Activities and JD parser read-only behavior.
	acts := decodeMap(t, alice.do("GET", "/api/activities?applicationId="+appID, nil, false))
	if len(acts["items"].([]any)) == 0 {
		t.Fatal("activities empty")
	}
	if w := alice.do("GET", "/api/activities?applicationId="+appID+"&limit=0", nil, false); w.Code != 400 {
		t.Fatalf("limit=0 should be 400, got %d", w.Code)
	}
	beforeApps := decodeMap(t, alice.do("GET", "/api/applications?limit=100", nil, false))["items"].([]any)
	jd := decodeMap(t, alice.do("POST", "/api/jd/parse", map[string]any{"text": "Company: Zeta Labs\nPosition: Go Engineer\nKubernetes"}, true))
	if jd["company"] != "Zeta Labs" || jd["position"] != "Go Engineer" {
		t.Fatalf("JD parse result wrong: %v", jd)
	}
	if w := alice.do("POST", "/api/jd/parse", map[string]any{"url": "http://169.254.169.254/latest"}, true); w.Code != 400 {
		t.Fatalf("metadata SSRF URL got %d", w.Code)
	}
	afterApps := decodeMap(t, alice.do("GET", "/api/applications?limit=100", nil, false))["items"].([]any)
	if len(afterApps) != len(beforeApps) {
		t.Fatal("JD parse created applications")
	}
}

func TestFileLimitsAndS3ObjectLifecycle(t *testing.T) {
	f := newSystemFixture(t, func(cfg *bootstrap.Config) {
		cfg.MaxFileBytes = 1024
		cfg.FileQuotaBytes = 1500
	})
	c := registerClient(t, f, "quota")
	app1 := createAppAt(t, c, applications.StatusApplied)
	app2 := createAppAt(t, c, applications.StatusApplied)
	id1, id2 := strField(app1, "id"), strField(app2, "id")
	if w := uploadBytes(c, "/api/applications/"+id1+"/files", "a.txt", "text/plain", bytes.Repeat([]byte("a"), 900)); w.Code != 201 {
		t.Fatalf("900B upload got %d: %s", w.Code, w.Body.String())
	}
	if w := uploadBytes(c, "/api/applications/"+id2+"/files", "b.txt", "text/plain", bytes.Repeat([]byte("b"), 900)); w.Code != 409 {
		t.Fatalf("quota exceeding second upload got %d: %s", w.Code, w.Body.String())
	}
	if w := uploadBytes(c, "/api/applications/"+id2+"/files", "big.txt", "text/plain", bytes.Repeat([]byte("c"), 2000)); w.Code != 400 {
		t.Fatalf("oversized upload got %d", w.Code)
	}

	s3Endpoint := os.Getenv("TEST_S3_ENDPOINT")
	if s3Endpoint == "" {
		t.Skip("TEST_S3_ENDPOINT not set; local object lifecycle tested separately")
	}
	t.Run("s3-backed HTTP files", func(t *testing.T) {
		bucket := "offerlog-http-" + strings.ReplaceAll(uuid.NewString(), "-", "")
		s3f := newSystemFixture(t, func(cfg *bootstrap.Config) {
			cfg.ObjectStoreProvider = "s3"
			cfg.S3.Endpoint = s3Endpoint
			cfg.S3.Region = "us-east-1"
			cfg.S3.Bucket = bucket
			cfg.S3.AccessKey = os.Getenv("TEST_S3_ACCESS_KEY")
			cfg.S3.SecretKey = os.Getenv("TEST_S3_SECRET_KEY")
		})
		owner := registerClient(t, s3f, "s3-owner")
		other := registerClient(t, s3f, "s3-other")
		app := createAppAt(t, owner, applications.StatusApplied)
		appID := strField(app, "id")
		content := []byte("s3 resume payload")
		up := uploadBytes(owner, "/api/applications/"+appID+"/files", "cv.txt", "text/plain", content)
		if up.Code != 201 {
			t.Fatalf("s3 upload: %d %s", up.Code, up.Body.String())
		}
		fileID := strField(decodeMap(t, up), "id")
		if w := other.do("GET", "/api/files/"+fileID+"/download", nil, false); w.Code != 404 {
			t.Fatalf("cross-user S3 download got %d", w.Code)
		}
		dl := owner.do("GET", "/api/files/"+fileID+"/download", nil, false)
		if dl.Code != 200 || !bytes.Equal(dl.Body.Bytes(), content) {
			t.Fatalf("S3 download mismatch: %d %s", dl.Code, dl.Body.String())
		}
		var key string
		if err := s3f.app.Pool.QueryRow(context.Background(), `SELECT object_key FROM attachments WHERE id=$1`, fileID).Scan(&key); err != nil {
			t.Fatal(err)
		}
		if w := owner.do("DELETE", "/api/applications/"+appID, nil, true); w.Code != 204 {
			t.Fatalf("delete S3-backed app: %d %s", w.Code, w.Body.String())
		}
		if rc, err := s3f.app.Store.Get(context.Background(), key); err == nil {
			rc.Close()
			t.Fatal("S3 object still exists after application deletion")
		}
	})
}
