package applications

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const applicationColumns = `id, company, position, job_url, job_description, notes, current_status, status_changed_at, created_at, updated_at`
const eventColumns = `id, application_id, type, occurred_at, note, created_at, updated_at`
const historyColumns = `id, application_id, from_status, to_status, changed_at, note`

type Repository struct {
	pool *pgxpool.Pool
}

func NewRepository(pool *pgxpool.Pool) *Repository {
	return &Repository{pool: pool}
}

func (r *Repository) Pool() *pgxpool.Pool { return r.pool }

func (r *Repository) inTx(ctx context.Context, fn func(pgx.Tx) error) error {
	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func scanApplication(row pgx.Row) (Application, error) {
	var a Application
	err := row.Scan(&a.ID, &a.Company, &a.Position, &a.JobURL, &a.JobDescription, &a.Notes, &a.Status, &a.StatusChangedAt, &a.CreatedAt, &a.UpdatedAt)
	return a, err
}

func scanEvent(row pgx.Row) (Event, error) {
	var e Event
	err := row.Scan(&e.ID, &e.ApplicationID, &e.Type, &e.OccurredAt, &e.Note, &e.CreatedAt, &e.UpdatedAt)
	return e, err
}

func lockOwnedStatus(ctx context.Context, tx pgx.Tx, userID, appID uuid.UUID) (Status, error) {
	var status Status
	err := tx.QueryRow(ctx, `SELECT current_status FROM applications WHERE id = $1 AND user_id = $2 FOR UPDATE`, appID, userID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errApplicationNotFound
	}
	return status, err
}

func (r *Repository) get(ctx context.Context, userID, appID uuid.UUID) (Application, error) {
	app, err := scanApplication(r.pool.QueryRow(ctx, `SELECT `+applicationColumns+` FROM applications WHERE id = $1 AND user_id = $2`, appID, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Application{}, errApplicationNotFound
	}
	return app, err
}

type ListFilter struct {
	Statuses   []Status
	EventTypes []EventType
	CursorTime time.Time
	CursorID   uuid.UUID
	HasCursor  bool
	Limit      int
}

func statusStrings(values []Status) []string {
	out := make([]string, len(values))
	for i, v := range values {
		out[i] = string(v)
	}
	return out
}

func eventTypeStrings(values []EventType) []string {
	out := make([]string, len(values))
	for i, v := range values {
		out[i] = string(v)
	}
	return out
}

func (r *Repository) list(ctx context.Context, userID uuid.UUID, f ListFilter) ([]Application, error) {
	where := []string{"user_id = $1"}
	args := []any{userID}
	if len(f.Statuses) > 0 {
		args = append(args, statusStrings(f.Statuses))
		where = append(where, `current_status = ANY($`+itoa(len(args))+`::text[])`)
	}
	if len(f.EventTypes) > 0 {
		args = append(args, eventTypeStrings(f.EventTypes))
		where = append(where, `EXISTS (SELECT 1 FROM application_events e WHERE e.application_id = applications.id AND e.type = ANY($`+itoa(len(args))+`::text[]))`)
	}
	if f.HasCursor {
		args = append(args, f.CursorTime, f.CursorID)
		p := itoa(len(args))
		where = append(where, `(created_at < $`+itoa(len(args)-1)+` OR (created_at = $`+itoa(len(args)-1)+` AND id < $`+p+`))`)
	}
	args = append(args, f.Limit)
	query := `SELECT ` + applicationColumns + ` FROM applications WHERE ` + strings.Join(where, ` AND `) +
		` ORDER BY created_at DESC, id DESC LIMIT $` + itoa(len(args))
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Application, 0)
	for rows.Next() {
		a, err := scanApplication(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, a)
	}
	return items, rows.Err()
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

func (r *Repository) listHistory(ctx context.Context, userID, appID uuid.UUID, limit int, cursorTime time.Time, cursorID uuid.UUID, hasCursor bool) ([]StatusChange, error) {
	var owned int
	if err := r.pool.QueryRow(ctx, `SELECT 1 FROM applications WHERE id = $1 AND user_id = $2`, appID, userID).Scan(&owned); errors.Is(err, pgx.ErrNoRows) {
		return nil, errApplicationNotFound
	} else if err != nil {
		return nil, err
	}

	query := `SELECT ` + historyColumns + ` FROM application_status_changes WHERE application_id = $1`
	args := []any{appID}
	if hasCursor {
		query += ` AND (changed_at > $2 OR (changed_at = $2 AND id > $3))`
		args = append(args, cursorTime, cursorID)
	}
	args = append(args, limit)
	query += ` ORDER BY changed_at ASC, id ASC LIMIT $` + itoa(len(args))
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]StatusChange, 0)
	for rows.Next() {
		var h StatusChange
		if err := rows.Scan(&h.ID, &h.ApplicationID, &h.FromStatus, &h.ToStatus, &h.ChangedAt, &h.Note); err != nil {
			return nil, err
		}
		items = append(items, h)
	}
	return items, rows.Err()
}

func (r *Repository) listEvents(ctx context.Context, userID, appID uuid.UUID, limit int, cursorTime time.Time, cursorID uuid.UUID, hasCursor bool) ([]Event, error) {
	var owned int
	if err := r.pool.QueryRow(ctx, `SELECT 1 FROM applications WHERE id = $1 AND user_id = $2`, appID, userID).Scan(&owned); errors.Is(err, pgx.ErrNoRows) {
		return nil, errApplicationNotFound
	} else if err != nil {
		return nil, err
	}

	query := `SELECT ` + eventColumns + ` FROM application_events WHERE application_id = $1`
	args := []any{appID}
	if hasCursor {
		query += ` AND (occurred_at > $2 OR (occurred_at = $2 AND id > $3))`
		args = append(args, cursorTime, cursorID)
	}
	args = append(args, limit)
	query += ` ORDER BY occurred_at ASC, id ASC LIMIT $` + itoa(len(args))
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Event, 0)
	for rows.Next() {
		e, err := scanEvent(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, e)
	}
	return items, rows.Err()
}
