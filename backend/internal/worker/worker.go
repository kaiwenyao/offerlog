package worker

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Worker struct {
	pool     *pgxpool.Pool
	interval time.Duration
	logger   *slog.Logger
}

func New(pool *pgxpool.Pool, interval time.Duration, logger *slog.Logger) *Worker {
	if interval <= 0 {
		interval = 30 * time.Second
	}
	if logger == nil {
		logger = slog.Default()
	}
	return &Worker{pool: pool, interval: interval, logger: logger}
}

func (w *Worker) Run(ctx context.Context) error {
	if _, err := w.ProcessOnce(ctx); err != nil {
		w.logger.Error("worker initial run failed", "error", err)
	}
	ticker := time.NewTicker(w.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			if _, err := w.ProcessOnce(ctx); err != nil {
				w.logger.Error("worker run failed", "error", err)
			}
		}
	}
}

// maxTitleRunes mirrors the CHECK constraint on notifications.title.
const maxTitleRunes = 300

// notificationTitle keeps the title within the column limit. A company name may
// itself be 300 characters, and one rejected insert would roll back the batch
// and block reminders for every user.
func notificationTitle(company string) string {
	title := []rune("Upcoming interview: " + company)
	if len(title) > maxTitleRunes {
		title = append(title[:maxTitleRunes-1], '…')
	}
	return string(title)
}

// ProcessOnce materializes due interview reminders into deduplicated user
// notifications. Its row locks and unique dedupe_key make concurrent workers safe.
func (w *Worker) ProcessOnce(ctx context.Context) (int, error) {
	tx, err := w.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	now := time.Now().UTC()
	rows, err := tx.Query(ctx, `SELECT r.id, r.user_id, r.application_id,
			e.occurred_at - r.lead_seconds * interval '1 second' AS remind_at,
			a.company, a.position, e.occurred_at
		FROM reminders r
		JOIN application_events e ON e.id = r.event_id
		JOIN applications a ON a.id = r.application_id
		WHERE r.enabled = TRUE AND r.sent_at IS NULL
		  AND a.user_id = r.user_id
		  AND (e.occurred_at - r.lead_seconds * interval '1 second') <= $1
		ORDER BY e.occurred_at ASC, r.id ASC
		LIMIT 200 FOR UPDATE OF r SKIP LOCKED`, now)
	if err != nil {
		return 0, err
	}

	type due struct {
		reminderID, userID, appID uuid.UUID
		remindAt, startsAt        time.Time
		company, position         string
	}
	var batch []due
	for rows.Next() {
		var d due
		if err := rows.Scan(&d.reminderID, &d.userID, &d.appID, &d.remindAt, &d.company, &d.position, &d.startsAt); err != nil {
			rows.Close()
			return 0, err
		}
		batch = append(batch, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}

	created := 0
	for _, d := range batch {
		key := fmt.Sprintf("reminder:%s:%d", d.reminderID, d.remindAt.UTC().UnixNano())
		title := notificationTitle(d.company)
		body := d.position + " interview at " + d.startsAt.UTC().Format(time.RFC3339)
		tag, err := tx.Exec(ctx, `INSERT INTO notifications
			(id, user_id, application_id, reminder_id, kind, title, body, dedupe_key, created_at)
			VALUES ($1,$2,$3,$4,'INTERVIEW_REMINDER',$5,$6,$7,$8)
			ON CONFLICT (dedupe_key) DO NOTHING`,
			uuid.New(), d.userID, d.appID, d.reminderID, title, body, key, now)
		if err != nil {
			return 0, err
		}
		created += int(tag.RowsAffected())
		if _, err := tx.Exec(ctx, `UPDATE reminders SET sent_at=$2, updated_at=$2 WHERE id=$1`, d.reminderID, now); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= $1`, now); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return created, nil
}
