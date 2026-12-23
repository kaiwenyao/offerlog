package identity

import (
	"strings"
	"testing"
)

func TestNormalizeEmail(t *testing.T) {
	got, err := normalizeEmail("  Alice@Example.COM ")
	if err != nil || got != "alice@example.com" {
		t.Fatalf("got %q, %v", got, err)
	}
	for _, bad := range []string{"", "@example.com", "Alice <alice@example.com>", "a b@example.com"} {
		if _, err := normalizeEmail(bad); err == nil {
			t.Fatalf("expected %q to fail", bad)
		}
	}
}

func TestValidatePassword(t *testing.T) {
	if err := validatePassword("short"); err == nil {
		t.Fatal("short password accepted")
	}
	if err := validatePassword(strings.Repeat("x", 73)); err == nil {
		t.Fatal("73-byte bcrypt password accepted")
	}
	if err := validatePassword("long-enough-password"); err != nil {
		t.Fatalf("valid password rejected: %v", err)
	}
}

func TestCSRFTokenBindsSession(t *testing.T) {
	s := &Service{csrfSecret: []byte("test-secret")}
	token := s.CSRFToken("session-one")
	if !s.verifyCSRF("session-one", token) || s.verifyCSRF("session-two", token) || s.verifyCSRF("session-one", "bad") {
		t.Fatal("CSRF token not bound to session")
	}
}
