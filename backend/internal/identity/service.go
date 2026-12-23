package identity

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/mail"
	"strings"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

const (
	CookieName = "offerlog_session"
	csrfHeader = "X-CSRF-Token"
)

type User struct {
	ID        uuid.UUID `json:"id"`
	Email     string    `json:"email"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Config struct {
	CSRFSecret       string
	SessionTTL       time.Duration
	SecureCookies    bool
	RegistrationOpen bool
}

type Service struct {
	pool             *pgxpool.Pool
	csrfSecret       []byte
	sessionTTL       time.Duration
	secureCookies    bool
	registrationOpen bool
	now              func() time.Time
}

func NewService(pool *pgxpool.Pool, cfg Config) (*Service, error) {
	if strings.TrimSpace(cfg.CSRFSecret) == "" {
		return nil, errors.New("CSRF_SECRET is required")
	}
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 30 * 24 * time.Hour
	}
	return &Service{
		pool:             pool,
		csrfSecret:       []byte(cfg.CSRFSecret),
		sessionTTL:       cfg.SessionTTL,
		secureCookies:    cfg.SecureCookies,
		registrationOpen: cfg.RegistrationOpen,
		now:              time.Now,
	}, nil
}

func normalizeEmail(raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || len(email) < 3 || len(email) > 254 {
		return "", httpx.BadRequest("invalid_email", "enter a valid email address")
	}
	return email, nil
}

func validatePassword(password string) error {
	if len(password) < 10 || len(password) > 72 {
		return httpx.BadRequest("invalid_password", "password must be between 10 and 72 bytes (bcrypt limit)")
	}
	return nil
}

func validateName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 120 {
		return "", httpx.BadRequest("invalid_name", "name must be between 1 and 120 characters")
	}
	return name, nil
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func (s *Service) CSRFToken(rawSessionToken string) string {
	mac := hmac.New(sha256.New, s.csrfSecret)
	mac.Write([]byte(rawSessionToken))
	return hex.EncodeToString(mac.Sum(nil))
}

func (s *Service) verifyCSRF(rawSessionToken, token string) bool {
	expected := s.CSRFToken(rawSessionToken)
	return hmac.Equal([]byte(expected), []byte(token))
}

func (s *Service) Register(ctx context.Context, email, password, name string) (User, string, error) {
	if !s.registrationOpen {
		return User{}, "", httpx.Forbidden("registration_closed", "self-service registration is disabled")
	}
	return s.CreateUser(ctx, email, password, name, false)
}

// CreateUser is also used by the offline administrator command, which may
// create accounts even when self-service registration is disabled.
func (s *Service) CreateUser(ctx context.Context, email, password, name string, ifNotExists bool) (User, string, error) {
	email, err := normalizeEmail(email)
	if err != nil {
		return User{}, "", err
	}
	if err := validatePassword(password); err != nil {
		return User{}, "", err
	}
	name, err = validateName(name)
	if err != nil {
		return User{}, "", err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return User{}, "", err
	}
	now := s.now().UTC()
	user := User{ID: uuid.New(), Email: email, Name: name, CreatedAt: now, UpdatedAt: now}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return User{}, "", err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `INSERT INTO users (id, email, password_hash, name, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6)`, user.ID, user.Email, string(hash), user.Name, user.CreatedAt, user.UpdatedAt)
	if err != nil {
		if httpx.IsSQLState(err, "23505") {
			if ifNotExists {
				_ = tx.Rollback(ctx)
				var existing User
				qerr := s.pool.QueryRow(ctx, `SELECT id, email, name, created_at, updated_at FROM users WHERE email = $1`, email).
					Scan(&existing.ID, &existing.Email, &existing.Name, &existing.CreatedAt, &existing.UpdatedAt)
				return existing, "", qerr
			}
			return User{}, "", httpx.Conflict("email_taken", "email is already registered")
		}
		return User{}, "", err
	}
	rawToken, err := s.insertSession(ctx, tx, user.ID, now)
	if err != nil {
		return User{}, "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return User{}, "", err
	}
	return user, rawToken, nil
}

func (s *Service) Login(ctx context.Context, email, password string) (User, string, error) {
	email, err := normalizeEmail(email)
	if err != nil || password == "" {
		_ = bcrypt.CompareHashAndPassword([]byte("$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy"), []byte(password))
		return User{}, "", httpx.Unauthorized("invalid email or password")
	}
	var user User
	var hash string
	err = s.pool.QueryRow(ctx, `SELECT id, email, name, password_hash, created_at, updated_at FROM users WHERE email = $1`, email).
		Scan(&user.ID, &user.Email, &user.Name, &hash, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		_ = bcrypt.CompareHashAndPassword([]byte("$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy"), []byte(password))
		return User{}, "", httpx.Unauthorized("invalid email or password")
	}
	if err != nil {
		return User{}, "", err
	}
	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)); err != nil {
		return User{}, "", httpx.Unauthorized("invalid email or password")
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return User{}, "", err
	}
	defer tx.Rollback(ctx)
	now := s.now().UTC()
	rawToken, err := s.insertSession(ctx, tx, user.ID, now)
	if err != nil {
		return User{}, "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return User{}, "", err
	}
	return user, rawToken, nil
}

func (s *Service) insertSession(ctx context.Context, tx pgx.Tx, userID uuid.UUID, now time.Time) (string, error) {
	rawBytes := make([]byte, 32)
	if _, err := rand.Read(rawBytes); err != nil {
		return "", err
	}
	rawToken := base64.RawURLEncoding.EncodeToString(rawBytes)
	_, err := tx.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
		VALUES ($1, $2, $3, $4)`, hashToken(rawToken), userID, now.Add(s.sessionTTL), now)
	return rawToken, err
}

func (s *Service) Authenticate(ctx context.Context, rawToken string) (User, error) {
	if rawToken == "" {
		return User{}, httpx.Unauthorized("sign in required")
	}
	var user User
	err := s.pool.QueryRow(ctx, `SELECT u.id, u.email, u.name, u.created_at, u.updated_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > $2`, hashToken(rawToken), s.now().UTC()).
		Scan(&user.ID, &user.Email, &user.Name, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, httpx.Unauthorized("session is invalid or expired")
	}
	if err != nil {
		return User{}, err
	}
	return user, nil
}

func (s *Service) Logout(ctx context.Context, rawToken string) error {
	if rawToken == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, hashToken(rawToken))
	return err
}

func (s *Service) CleanupExpiredSessions(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= $1`, s.now().UTC())
	return tag.RowsAffected(), err
}
