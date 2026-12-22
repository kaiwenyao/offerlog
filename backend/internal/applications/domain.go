package applications

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

type Status string

const (
	StatusApplied    Status = "APPLIED"
	StatusInProgress Status = "IN_PROGRESS"
	StatusRejected   Status = "REJECTED"
	StatusOffer      Status = "OFFER"
)

var AllStatuses = []Status{StatusApplied, StatusInProgress, StatusRejected, StatusOffer}

func (s Status) Valid() bool {
	switch s {
	case StatusApplied, StatusInProgress, StatusRejected, StatusOffer:
		return true
	default:
		return false
	}
}

// CanTransition is the normal state-change matrix. Reopening is intentionally
// excluded and must use CanReopen through the explicit reopen operation.
func CanTransition(from, to Status) bool {
	switch from {
	case StatusApplied:
		return to == StatusInProgress || to == StatusRejected
	case StatusInProgress:
		return to == StatusOffer || to == StatusRejected
	default:
		return false
	}
}

func CanReopen(from, to Status) bool {
	return (from == StatusRejected || from == StatusOffer) && to == StatusInProgress
}

type EventType string

const (
	EventOAReceived         EventType = "OA_RECEIVED"
	EventOACompleted        EventType = "OA_COMPLETED"
	EventInterviewInvited   EventType = "INTERVIEW_INVITED"
	EventInterviewScheduled EventType = "INTERVIEW_SCHEDULED"
	EventInterviewCompleted EventType = "INTERVIEW_COMPLETED"
)

var AllEventTypes = []EventType{
	EventOAReceived,
	EventOACompleted,
	EventInterviewInvited,
	EventInterviewScheduled,
	EventInterviewCompleted,
}

func (t EventType) Valid() bool {
	switch t {
	case EventOAReceived, EventOACompleted, EventInterviewInvited, EventInterviewScheduled, EventInterviewCompleted:
		return true
	default:
		return false
	}
}

var (
	ErrInvalidStatus = errors.New("invalid status")
	ErrInvalidEvent  = errors.New("invalid event")
)

func ValidateEventTime(typ EventType, occurredAt, now time.Time) error {
	if !typ.Valid() {
		return fmt.Errorf("%w: unsupported event type %q", ErrInvalidEvent, typ)
	}
	if typ != EventInterviewScheduled && occurredAt.After(now) {
		return fmt.Errorf("%w: only INTERVIEW_SCHEDULED may use a future occurredAt", ErrInvalidEvent)
	}
	return nil
}

type Application struct {
	ID              uuid.UUID `json:"id"`
	Company         string    `json:"company"`
	Position        string    `json:"position"`
	JobURL          string    `json:"jobUrl"`
	JobDescription  string    `json:"jobDescription"`
	Notes           string    `json:"notes"`
	Status          Status    `json:"status"`
	StatusChangedAt time.Time `json:"statusChangedAt"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

type StatusChange struct {
	ID            uuid.UUID `json:"id"`
	ApplicationID uuid.UUID `json:"applicationId"`
	FromStatus    *Status   `json:"fromStatus"`
	ToStatus      Status    `json:"toStatus"`
	ChangedAt     time.Time `json:"changedAt"`
	Note          string    `json:"note"`
}

type Event struct {
	ID            uuid.UUID `json:"id"`
	ApplicationID uuid.UUID `json:"applicationId"`
	Type          EventType `json:"type"`
	OccurredAt    time.Time `json:"occurredAt"`
	Note          string    `json:"note"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

func cleanRequiredField(value string, maxRunes int) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" || len([]rune(value)) > maxRunes {
		return "", ErrInvalidField
	}
	return value, nil
}

func cleanOptionalField(value string, maxRunes int) (string, error) {
	if len([]rune(value)) > maxRunes {
		return "", ErrInvalidField
	}
	return value, nil
}

var ErrInvalidField = errors.New("invalid field")
