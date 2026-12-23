package applications

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var errApplicationNotFound = errors.New("application not found")

func notFoundOr(err error) error {
	if errors.Is(err, errApplicationNotFound) || errors.Is(err, pgx.ErrNoRows) {
		return httpx.NotFound("application not found")
	}
	return err
}

type CreateInput struct {
	Company        string `json:"company"`
	Position       string `json:"position"`
	JobURL         string `json:"jobUrl"`
	JobDescription string `json:"jobDescription"`
	Notes          string `json:"notes"`
}

type PatchInput struct {
	Company        *string `json:"company"`
	Position       *string `json:"position"`
	JobURL         *string `json:"jobUrl"`
	JobDescription *string `json:"jobDescription"`
	Notes          *string `json:"notes"`
}

type TransitionInput struct {
	FromStatus Status `json:"fromStatus"`
	ToStatus   Status `json:"toStatus"`
	Note       string `json:"note"`
}

type ReopenInput struct {
	FromStatus Status `json:"fromStatus"`
	Note       string `json:"note"`
}

type CreateEventInput struct {
	Type       EventType `json:"type"`
	OccurredAt time.Time `json:"occurredAt"`
	Note       string    `json:"note"`
}

type PatchEventInput struct {
	Type       *EventType `json:"type"`
	OccurredAt *time.Time `json:"occurredAt"`
	Note       *string    `json:"note"`
}

type Service struct {
	repo     *Repository
	now      func() time.Time
	onDelete func(ctx context.Context, objectKeys []string)
}

func NewService(repo *Repository) *Service {
	return &Service{repo: repo, now: time.Now}
}

func (s *Service) SetObjectCleanup(fn func(ctx context.Context, objectKeys []string)) {
	s.onDelete = fn
}

func validateOptionalURL(raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	if len(raw) > 2048 {
		return "", httpx.BadRequest("invalid_job_url", "jobUrl is too long")
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "", httpx.BadRequest("invalid_job_url", "jobUrl must be an http(s) URL without credentials")
	}
	return raw, nil
}

func validateCreate(in CreateInput) (CreateInput, error) {
	company, err := cleanRequiredField(in.Company, 300)
	if err != nil {
		return in, httpx.BadRequest("invalid_company", "company must be between 1 and 300 characters")
	}
	position, err := cleanRequiredField(in.Position, 300)
	if err != nil {
		return in, httpx.BadRequest("invalid_position", "position must be between 1 and 300 characters")
	}
	in.Company, in.Position = company, position
	var errURL error
	in.JobURL, errURL = validateOptionalURL(strings.TrimSpace(in.JobURL))
	if errURL != nil {
		return in, errURL
	}
	if len([]rune(in.JobDescription)) > 100000 || len([]rune(in.Notes)) > 20000 {
		return in, httpx.BadRequest("invalid_field_length", "jobDescription or notes exceeds the maximum length")
	}
	return in, nil
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (Application, error) {
	apps, err := s.createBatch(ctx, userID, []CreateInput{in}, false)
	if err != nil {
		return Application{}, err
	}
	return apps[0], nil
}

// CreateBatch atomically creates up to 5000 applications in APPLIED, each with
// its initial status-history row. CSV import uses this all-or-nothing contract.
func (s *Service) CreateBatch(ctx context.Context, userID uuid.UUID, inputs []CreateInput) ([]Application, error) {
	return s.createBatch(ctx, userID, inputs, true)
}

func (s *Service) createBatch(ctx context.Context, userID uuid.UUID, inputs []CreateInput, labelRows bool) ([]Application, error) {
	if len(inputs) > 5000 {
		return nil, httpx.BadRequest("too_many_rows", "cannot create more than 5000 applications in one batch")
	}
	validated := make([]CreateInput, len(inputs))
	for i, in := range inputs {
		v, err := validateCreate(in)
		if err != nil {
			if labelRows {
				var appErr *httpx.AppError
				if errors.As(err, &appErr) {
					return nil, httpx.Error(appErr.Status, appErr.Code, fmt.Sprintf("row %d: %s", i+1, appErr.Message))
				}
			}
			return nil, err
		}
		validated[i] = v
	}
	now := s.now().UTC()
	apps := make([]Application, len(validated))
	for i, in := range validated {
		apps[i] = Application{
			ID: uuid.New(), Company: in.Company, Position: in.Position,
			JobURL: in.JobURL, JobDescription: in.JobDescription, Notes: in.Notes,
			Status: StatusApplied, StatusChangedAt: now, CreatedAt: now, UpdatedAt: now,
		}
	}
	err := s.repo.inTx(ctx, func(tx pgx.Tx) error {
		for _, app := range apps {
			if _, err := tx.Exec(ctx, `INSERT INTO applications
				(id, user_id, company, position, job_url, job_description, notes, current_status, status_changed_at, created_at, updated_at)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
				app.ID, userID, app.Company, app.Position, app.JobURL, app.JobDescription, app.Notes, app.Status, app.StatusChangedAt, app.CreatedAt, app.UpdatedAt); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO application_status_changes (id, application_id, from_status, to_status, changed_at, note)
				VALUES ($1, $2, NULL, $3, $4, '')`, uuid.New(), app.ID, app.Status, now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return apps, nil
}

func (s *Service) Get(ctx context.Context, userID, appID uuid.UUID) (Application, error) {
	app, err := s.repo.get(ctx, userID, appID)
	return app, notFoundOr(err)
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, statuses []Status, eventTypes []EventType, cursor string, limit int) (httpx.Page[Application], error) {
	for _, st := range statuses {
		if !st.Valid() {
			return httpx.Page[Application]{}, httpx.BadRequest("invalid_status", "unknown status filter")
		}
	}
	for _, typ := range eventTypes {
		if !typ.Valid() {
			return httpx.Page[Application]{}, httpx.BadRequest("invalid_event_type", "unknown event type filter")
		}
	}
	if limit < 1 || limit > 200 {
		limit = 50
	}
	var tc cursorTimeID
	if err := decodeTimeCursor(cursor, &tc); err != nil {
		return httpx.Page[Application]{}, err
	}
	f := ListFilter{Statuses: statuses, EventTypes: eventTypes, Limit: limit + 1}
	if tc.ID != uuid.Nil {
		f.HasCursor, f.CursorTime, f.CursorID = true, tc.Time, tc.ID
	}
	items, err := s.repo.list(ctx, userID, f)
	if err != nil {
		return httpx.Page[Application]{}, err
	}
	page := httpx.Page[Application]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(cursorTimeID{Time: last.CreatedAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

type cursorTimeID struct {
	Time time.Time `json:"t"`
	ID   uuid.UUID `json:"id"`
}

func decodeTimeCursor(raw string, dst *cursorTimeID) error {
	if err := httpx.DecodeCursor(raw, dst); err != nil {
		return err
	}
	if raw != "" && (dst.ID == uuid.Nil || dst.Time.IsZero()) {
		return httpx.BadRequest("invalid_cursor", "cursor is incomplete")
	}
	return nil
}

func (s *Service) Update(ctx context.Context, userID, appID uuid.UUID, in PatchInput) (Application, error) {
	current, err := s.Get(ctx, userID, appID)
	if err != nil {
		return Application{}, err
	}
	if in.Company != nil {
		current.Company = *in.Company
	}
	if in.Position != nil {
		current.Position = *in.Position
	}
	if in.JobURL != nil {
		current.JobURL = *in.JobURL
	}
	if in.JobDescription != nil {
		current.JobDescription = *in.JobDescription
	}
	if in.Notes != nil {
		current.Notes = *in.Notes
	}
	merged, err := validateCreate(CreateInput{
		Company: current.Company, Position: current.Position, JobURL: current.JobURL,
		JobDescription: current.JobDescription, Notes: current.Notes,
	})
	if err != nil {
		return Application{}, err
	}
	current.Company, current.Position, current.JobURL = merged.Company, merged.Position, merged.JobURL
	current.JobDescription, current.Notes = merged.JobDescription, merged.Notes
	now := s.now().UTC()
	updated, err := scanApplication(s.repo.pool.QueryRow(ctx, `UPDATE applications
		SET company=$3, position=$4, job_url=$5, job_description=$6, notes=$7, updated_at=$8
		WHERE id=$1 AND user_id=$2
		RETURNING `+applicationColumns, appID, userID, current.Company, current.Position, current.JobURL, current.JobDescription, current.Notes, now))
	return updated, notFoundOr(err)
}

func (s *Service) Delete(ctx context.Context, userID, appID uuid.UUID) error {
	var keys []string
	err := s.repo.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := lockOwnedStatus(ctx, tx, userID, appID); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT object_key FROM attachments WHERE application_id = $1`, appID)
		if err != nil {
			return err
		}
		for rows.Next() {
			var key string
			if err := rows.Scan(&key); err != nil {
				rows.Close()
				return err
			}
			keys = append(keys, key)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM applications WHERE id = $1 AND user_id = $2`, appID, userID)
		if err == nil && tag.RowsAffected() == 0 {
			return errApplicationNotFound
		}
		return err
	})
	if err != nil {
		return notFoundOr(err)
	}
	if s.onDelete != nil && len(keys) > 0 {
		s.onDelete(context.WithoutCancel(ctx), keys)
	}
	return nil
}

func (s *Service) Transition(ctx context.Context, userID, appID uuid.UUID, in TransitionInput) (Application, error) {
	if !in.FromStatus.Valid() || !in.ToStatus.Valid() {
		return Application{}, httpx.BadRequest("invalid_status", "fromStatus and toStatus must be valid statuses")
	}
	if err := validateNote(in.Note); err != nil {
		return Application{}, err
	}
	return s.changeStatus(ctx, userID, appID, in.FromStatus, in.ToStatus, in.Note, false)
}

func (s *Service) Reopen(ctx context.Context, userID, appID uuid.UUID, in ReopenInput) (Application, error) {
	if !in.FromStatus.Valid() {
		return Application{}, httpx.BadRequest("invalid_status", "fromStatus must be a valid status")
	}
	if err := validateNote(in.Note); err != nil {
		return Application{}, err
	}
	return s.changeStatus(ctx, userID, appID, in.FromStatus, StatusInProgress, in.Note, true)
}

func (s *Service) changeStatus(ctx context.Context, userID, appID uuid.UUID, from, to Status, note string, reopen bool) (Application, error) {
	var updated Application
	err := s.repo.inTx(ctx, func(tx pgx.Tx) error {
		current, err := lockOwnedStatus(ctx, tx, userID, appID)
		if err != nil {
			return err
		}
		if current != from {
			return httpx.Conflict("stale_status", "current status differs from fromStatus; reload and retry")
		}
		allowed := CanTransition(current, to)
		if reopen {
			allowed = CanReopen(current, to)
		}
		if !allowed {
			code, msg := "invalid_transition", "status transition is not allowed"
			if reopen {
				code, msg = "invalid_reopen", "only REJECTED or OFFER applications can be reopened to IN_PROGRESS"
			}
			return httpx.Conflict(code, msg)
		}
		now := s.now().UTC()
		updated, err = scanApplication(tx.QueryRow(ctx, `UPDATE applications
			SET current_status=$4, status_changed_at=$5, updated_at=$5
			WHERE id=$1 AND user_id=$2 AND current_status=$3
			RETURNING `+applicationColumns, appID, userID, current, to, now))
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO application_status_changes
			(id, application_id, from_status, to_status, changed_at, note) VALUES ($1,$2,$3,$4,$5,$6)`,
			uuid.New(), appID, current, to, now, note)
		return err
	})
	if err != nil {
		return Application{}, notFoundOr(err)
	}
	return updated, nil
}

func (s *Service) StatusHistory(ctx context.Context, userID, appID uuid.UUID, cursor string, limit int) (httpx.Page[StatusChange], error) {
	if limit < 1 || limit > 200 {
		limit = 50
	}
	var tc cursorTimeID
	if err := decodeTimeCursor(cursor, &tc); err != nil {
		return httpx.Page[StatusChange]{}, err
	}
	items, err := s.repo.listHistory(ctx, userID, appID, limit+1, tc.Time, tc.ID, tc.ID != uuid.Nil)
	if err != nil {
		return httpx.Page[StatusChange]{}, notFoundOr(err)
	}
	page := httpx.Page[StatusChange]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(cursorTimeID{Time: last.ChangedAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

func validateNote(note string) error {
	if len([]rune(note)) > 4000 {
		return httpx.BadRequest("invalid_note", "note must not exceed 4000 characters")
	}
	return nil
}

func (s *Service) CreateEvent(ctx context.Context, userID, appID uuid.UUID, in CreateEventInput) (Event, error) {
	now := s.now().UTC()
	if err := ValidateEventTime(in.Type, in.OccurredAt, now); err != nil {
		return Event{}, httpx.BadRequest("invalid_event", err.Error())
	}
	if err := validateNote(in.Note); err != nil {
		return Event{}, err
	}
	var created Event
	err := s.repo.inTx(ctx, func(tx pgx.Tx) error {
		status, err := lockOwnedStatus(ctx, tx, userID, appID)
		if err != nil {
			return err
		}
		if status != StatusInProgress {
			return httpx.Conflict("events_require_in_progress", "events can only be added while the application is IN_PROGRESS")
		}
		now := s.now().UTC()
		if err := ValidateEventTime(in.Type, in.OccurredAt, now); err != nil {
			return httpx.BadRequest("invalid_event", err.Error())
		}
		created, err = scanEvent(tx.QueryRow(ctx, `INSERT INTO application_events
			(id, application_id, type, occurred_at, note, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
			RETURNING `+eventColumns, uuid.New(), appID, in.Type, in.OccurredAt, in.Note, now, now))
		return err
	})
	if err != nil {
		return Event{}, notFoundOr(err)
	}
	return created, nil
}

func (s *Service) Events(ctx context.Context, userID, appID uuid.UUID, cursor string, limit int) (httpx.Page[Event], error) {
	if limit < 1 || limit > 200 {
		limit = 50
	}
	var tc cursorTimeID
	if err := decodeTimeCursor(cursor, &tc); err != nil {
		return httpx.Page[Event]{}, err
	}
	items, err := s.repo.listEvents(ctx, userID, appID, limit+1, tc.Time, tc.ID, tc.ID != uuid.Nil)
	if err != nil {
		return httpx.Page[Event]{}, notFoundOr(err)
	}
	page := httpx.Page[Event]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(cursorTimeID{Time: last.OccurredAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

func (s *Service) UpdateEvent(ctx context.Context, userID, appID, eventID uuid.UUID, in PatchEventInput) (Event, error) {
	var updated Event
	err := s.repo.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := lockOwnedStatus(ctx, tx, userID, appID); err != nil {
			return err
		}
		current, err := scanEvent(tx.QueryRow(ctx, `SELECT `+eventColumns+` FROM application_events WHERE id=$1 AND application_id=$2 FOR UPDATE`, eventID, appID))
		if err != nil {
			return err
		}
		typ, occurredAt, note := current.Type, current.OccurredAt, current.Note
		if in.Type != nil {
			typ = *in.Type
		}
		if in.OccurredAt != nil {
			occurredAt = *in.OccurredAt
		}
		if in.Note != nil {
			note = *in.Note
		}
		now := s.now().UTC()
		if err := ValidateEventTime(typ, occurredAt, now); err != nil {
			return httpx.BadRequest("invalid_event", err.Error())
		}
		if err := validateNote(note); err != nil {
			return err
		}
		updated, err = scanEvent(tx.QueryRow(ctx, `UPDATE application_events
			SET type=$3, occurred_at=$4, note=$5, updated_at=$6
			WHERE id=$1 AND application_id=$2 RETURNING `+eventColumns,
			eventID, appID, typ, occurredAt, note, now))
		if err != nil {
			return err
		}
		if typ != EventInterviewScheduled {
			_, err = tx.Exec(ctx, `DELETE FROM reminders WHERE event_id = $1`, eventID)
		} else if !occurredAt.Equal(current.OccurredAt) {
			_, err = tx.Exec(ctx, `UPDATE reminders SET sent_at = NULL, updated_at = $2 WHERE event_id = $1`, eventID, now)
		}
		return err
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Event{}, httpx.NotFound("event not found")
		}
		return Event{}, notFoundOr(err)
	}
	return updated, nil
}

func (s *Service) DeleteEvent(ctx context.Context, userID, appID, eventID uuid.UUID) error {
	err := s.repo.inTx(ctx, func(tx pgx.Tx) error {
		if _, err := lockOwnedStatus(ctx, tx, userID, appID); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM application_events WHERE id=$1 AND application_id=$2`, eventID, appID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return pgx.ErrNoRows
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return httpx.NotFound("event not found")
		}
		return notFoundOr(err)
	}
	return nil
}
