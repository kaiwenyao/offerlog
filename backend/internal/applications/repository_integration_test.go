package applications_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"offerlog/backend/db"
	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/platform/httpx"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func repoFixture(t *testing.T) (context.Context, uuid.UUID, *applications.Service, func()) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		cancel()
		t.Fatal(err)
	}
	userID := uuid.New()
	_, err = pool.Exec(ctx, `INSERT INTO users (id, email, password_hash, name, created_at, updated_at)
		VALUES ($1, $2, 'x', 'Repo Test', now(), now())`, userID, fmt.Sprintf("repo-%s@example.com", userID))
	if err != nil {
		pool.Close()
		cancel()
		t.Fatal(err)
	}
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID)
		pool.Close()
		cancel()
	}
	return ctx, userID, applications.NewService(applications.NewRepository(pool)), cleanup
}

func TestRepositoryConcurrentTransitionAndTerminalEvents(t *testing.T) {
	ctx, userID, svc, cleanup := repoFixture(t)
	defer cleanup()

	app, err := svc.Create(ctx, userID, applications.CreateInput{Company: "Acme", Position: "Engineer"})
	if err != nil || app.Status != applications.StatusApplied {
		t.Fatalf("create: %+v %v", app, err)
	}
	hist, err := svc.StatusHistory(ctx, userID, app.ID, "", 50)
	if err != nil || len(hist.Items) != 1 || hist.Items[0].FromStatus != nil || hist.Items[0].ToStatus != applications.StatusApplied {
		t.Fatalf("initial history: %+v %v", hist, err)
	}
	if _, err := svc.Transition(ctx, userID, app.ID, applications.TransitionInput{FromStatus: applications.StatusApplied, ToStatus: applications.StatusOffer}); httpStatus(err) != 409 {
		t.Fatalf("APPLIED -> OFFER should be 409, got %v", err)
	}
	app, err = svc.Transition(ctx, userID, app.ID, applications.TransitionInput{FromStatus: applications.StatusApplied, ToStatus: applications.StatusInProgress})
	if err != nil {
		t.Fatal(err)
	}

	// Concurrent transitions from the same fromStatus: exactly one commits.
	results := make(chan error, 2)
	var wg sync.WaitGroup
	for _, target := range []applications.Status{applications.StatusOffer, applications.StatusRejected} {
		wg.Add(1)
		go func(target applications.Status) {
			defer wg.Done()
			_, err := svc.Transition(context.Background(), userID, app.ID, applications.TransitionInput{FromStatus: applications.StatusInProgress, ToStatus: target})
			results <- err
		}(target)
	}
	wg.Wait()
	close(results)
	okCount, conflictCount := 0, 0
	for err := range results {
		if err == nil {
			okCount++
		} else if httpStatus(err) == 409 {
			conflictCount++
		} else {
			t.Fatalf("unexpected transition error: %v", err)
		}
	}
	if okCount != 1 || conflictCount != 1 {
		t.Fatalf("got %d successes and %d conflicts", okCount, conflictCount)
	}

	// Add an event in progress, reach terminal state, verify history events stay editable.
	app, err = svc.Get(ctx, userID, app.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Reopen(ctx, userID, app.ID, applications.ReopenInput{FromStatus: app.Status}); err != nil {
		t.Fatalf("reopen terminal: %v", err)
	}
	scheduled, err := svc.CreateEvent(ctx, userID, app.ID, applications.CreateEventInput{Type: applications.EventInterviewScheduled, OccurredAt: time.Now().UTC().Add(48 * time.Hour)})
	if err != nil {
		t.Fatalf("future scheduled interview rejected: %v", err)
	}
	if _, err := svc.CreateEvent(ctx, userID, app.ID, applications.CreateEventInput{Type: applications.EventInterviewCompleted, OccurredAt: time.Now().UTC().Add(time.Hour)}); err == nil {
		t.Fatal("future completed interview accepted")
	}
	terminal, err := svc.Transition(ctx, userID, app.ID, applications.TransitionInput{FromStatus: applications.StatusInProgress, ToStatus: applications.StatusOffer})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateEvent(ctx, userID, app.ID, applications.CreateEventInput{Type: applications.EventOAReceived, OccurredAt: time.Now().UTC()}); httpStatus(err) != 409 {
		t.Fatalf("adding event in OFFER should be 409, got %v", err)
	}
	note := "corrected after offer"
	if _, err := svc.UpdateEvent(ctx, userID, app.ID, scheduled.ID, applications.PatchEventInput{Note: &note}); err != nil {
		t.Fatalf("editing history event in OFFER: %v", err)
	}
	if err := svc.DeleteEvent(ctx, userID, app.ID, scheduled.ID); err != nil {
		t.Fatalf("deleting history event in OFFER: %v", err)
	}
	after, err := svc.Get(ctx, userID, app.ID)
	if err != nil || after.Status != applications.StatusOffer || after.StatusChangedAt != terminal.StatusChangedAt {
		t.Fatalf("event edit/delete changed status: %+v %v", after, err)
	}
	if err := svc.Delete(ctx, userID, app.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Get(ctx, userID, app.ID); err == nil {
		t.Fatal("deleted application still readable")
	} else {
		var appErr *httpx.AppError
		if !errors.As(err, &appErr) || appErr.Status != 404 {
			t.Fatalf("expected 404 after delete, got %v", err)
		}
	}
}

func httpStatus(err error) int {
	var appErr *httpx.AppError
	if errors.As(err, &appErr) {
		return appErr.Status
	}
	return 0
}
