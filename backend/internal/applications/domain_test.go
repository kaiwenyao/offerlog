package applications

import (
	"errors"
	"testing"
	"time"
)

func TestStatusMachineTable(t *testing.T) {
	statuses := []Status{StatusApplied, StatusInProgress, StatusRejected, StatusOffer, Status("UNKNOWN")}
	allowedTransitions := map[[2]Status]bool{
		{StatusApplied, StatusInProgress}:  true,
		{StatusApplied, StatusRejected}:    true,
		{StatusInProgress, StatusOffer}:    true,
		{StatusInProgress, StatusRejected}: true,
	}
	allowedReopens := map[[2]Status]bool{
		{StatusRejected, StatusInProgress}: true,
		{StatusOffer, StatusInProgress}:    true,
	}

	for _, from := range statuses {
		for _, to := range statuses {
			if got := CanTransition(from, to); got != allowedTransitions[[2]Status{from, to}] {
				t.Errorf("CanTransition(%s, %s) = %v", from, to, got)
			}
			if got := CanReopen(from, to); got != allowedReopens[[2]Status{from, to}] {
				t.Errorf("CanReopen(%s, %s) = %v", from, to, got)
			}
		}
	}
	for _, s := range statuses[:4] {
		if !s.Valid() {
			t.Errorf("%s should be valid", s)
		}
	}
	if Status("").Valid() || Status("applied").Valid() {
		t.Fatal("empty or lowercase status accepted")
	}
}

func TestEventTimeRulesTable(t *testing.T) {
	now := time.Date(2026, 3, 10, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		name  string
		type_ EventType
		at    time.Time
		ok    bool
	}{
		{"oa received past", EventOAReceived, now.Add(-time.Hour), true},
		{"oa received now", EventOAReceived, now, true},
		{"oa received future", EventOAReceived, now.Add(time.Second), false},
		{"oa completed past", EventOACompleted, now.Add(-time.Minute), true},
		{"oa completed future", EventOACompleted, now.Add(time.Second), false},
		{"invite past", EventInterviewInvited, now.Add(-time.Minute), true},
		{"invite future", EventInterviewInvited, now.Add(time.Second), false},
		{"scheduled future day", EventInterviewScheduled, now.Add(24 * time.Hour), true},
		{"scheduled future year", EventInterviewScheduled, now.AddDate(1, 0, 0), true},
		{"scheduled past allowed", EventInterviewScheduled, now.Add(-24 * time.Hour), true},
		{"completed interview past", EventInterviewCompleted, now.Add(-time.Minute), true},
		{"completed interview future", EventInterviewCompleted, now.Add(time.Second), false},
		{"unknown type", EventType("OA"), now.Add(-time.Hour), false},
		{"empty type", EventType(""), now.Add(-time.Hour), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateEventTime(tc.type_, tc.at, now)
			if tc.ok && err != nil {
				t.Fatalf("expected valid, got %v", err)
			}
			if !tc.ok && !errors.Is(err, ErrInvalidEvent) {
				t.Fatalf("expected ErrInvalidEvent, got %v", err)
			}
		})
	}
}

func TestEventsAllowUnlimitedRepetition(t *testing.T) {
	now := time.Now().UTC()
	for i := 0; i < 100; i++ {
		for _, typ := range []EventType{EventOAReceived, EventOACompleted, EventInterviewInvited, EventInterviewCompleted} {
			if err := ValidateEventTime(typ, now.Add(-time.Duration(i)*time.Minute), now); err != nil {
				t.Fatalf("repetition %d (%s) rejected: %v", i, typ, err)
			}
		}
	}
}
