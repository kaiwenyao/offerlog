package files

import (
	"bytes"
	"context"
	"io"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"offerlog/backend/internal/platform/httpx"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Attachment struct {
	ID            uuid.UUID `json:"id"`
	ApplicationID uuid.UUID `json:"applicationId"`
	Filename      string    `json:"filename"`
	ContentType   string    `json:"contentType"`
	SizeBytes     int64     `json:"sizeBytes"`
	CreatedAt     time.Time `json:"createdAt"`
}

type Service struct {
	pool         *pgxpool.Pool
	store        ObjectStore
	maxFileBytes int64
	quotaBytes   int64
}

func NewService(pool *pgxpool.Pool, store ObjectStore, maxFileBytes, quotaBytes int64) *Service {
	if maxFileBytes <= 0 {
		maxFileBytes = 20 << 20
	}
	if quotaBytes <= 0 {
		quotaBytes = 2 << 30
	}
	return &Service{pool: pool, store: store, maxFileBytes: maxFileBytes, quotaBytes: quotaBytes}
}

func (s *Service) CleanupKeys(ctx context.Context, keys []string) {
	for _, key := range keys {
		cleanupCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		_ = s.store.Delete(cleanupCtx, key)
		cancel()
	}
}

var allowedExtensions = map[string]bool{
	".pdf": true, ".txt": true, ".md": true, ".doc": true, ".docx": true,
	".png": true, ".jpg": true, ".jpeg": true, ".webp": true,
}

func validateFileContent(filename, declaredType string, data []byte) (string, error) {
	declared := strings.ToLower(strings.TrimSpace(strings.Split(declaredType, ";")[0]))
	bad := func() (string, error) {
		return "", httpx.BadRequest("unsupported_file_type", "file content does not match its allowed document/image type")
	}
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".pdf":
		if bytes.HasPrefix(data, []byte("%PDF-")) {
			return "application/pdf", nil
		}
	case ".txt":
		if utf8.Valid(data) && !bytes.Contains(data, []byte{0}) {
			return "text/plain", nil
		}
	case ".md":
		if utf8.Valid(data) && !bytes.Contains(data, []byte{0}) {
			if declared == "text/markdown" {
				return "text/markdown", nil
			}
			return "text/plain", nil
		}
	case ".png":
		if len(data) >= 8 && bytes.Equal(data[:8], []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}) {
			return "image/png", nil
		}
	case ".jpg", ".jpeg":
		if len(data) >= 3 && bytes.Equal(data[:3], []byte{0xff, 0xd8, 0xff}) {
			return "image/jpeg", nil
		}
	case ".webp":
		if len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
			return "image/webp", nil
		}
	case ".docx":
		if len(data) >= 4 && bytes.HasPrefix(data, []byte{'P', 'K', 3, 4}) &&
			(declared == "" || declared == "application/zip" || declared == "application/octet-stream" || declared == "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
			return "application/vnd.openxmlformats-officedocument.wordprocessingml.document", nil
		}
	case ".doc":
		if len(data) >= 8 && bytes.Equal(data[:8], []byte{0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1}) &&
			(declared == "" || declared == "application/msword" || declared == "application/octet-stream") {
			return "application/msword", nil
		}
	}
	return bad()
}

func cleanFilename(name string) (string, error) {
	name = strings.TrimSpace(filepath.Base(strings.ReplaceAll(name, "\\", "/")))
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, name)
	if name == "" || name == "." || name == ".." || len([]rune(name)) > 255 {
		return "", httpx.BadRequest("invalid_filename", "invalid filename")
	}
	ext := strings.ToLower(filepath.Ext(name))
	if !allowedExtensions[ext] {
		return "", httpx.BadRequest("unsupported_file_type", "allowed file types: pdf, txt, md, doc, docx, png, jpg, webp")
	}
	return name, nil
}

const attachmentCols = `id, application_id, filename, content_type, size_bytes, created_at`

func scanAttachment(row pgx.Row) (Attachment, error) {
	var a Attachment
	err := row.Scan(&a.ID, &a.ApplicationID, &a.Filename, &a.ContentType, &a.SizeBytes, &a.CreatedAt)
	return a, err
}

func (s *Service) Upload(ctx context.Context, userID, appID uuid.UUID, headerFilename, declaredType string, src io.Reader) (Attachment, error) {
	filename, err := cleanFilename(headerFilename)
	if err != nil {
		return Attachment{}, err
	}
	data, err := io.ReadAll(io.LimitReader(src, s.maxFileBytes+1))
	if err != nil {
		return Attachment{}, err
	}
	if int64(len(data)) > s.maxFileBytes {
		return Attachment{}, httpx.BadRequest("file_too_large", "file exceeds maximum size")
	}
	if len(data) == 0 {
		return Attachment{}, httpx.BadRequest("empty_file", "file must not be empty")
	}
	contentType, err := validateFileContent(filename, declaredType, data)
	if err != nil {
		return Attachment{}, err
	}

	key := userID.String() + "/" + appID.String() + "/" + uuid.NewString()
	if err := s.store.Put(ctx, key, data, contentType); err != nil {
		return Attachment{}, err
	}
	var created Attachment
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		// Serialize per-user quota checks and verify current ownership in one transaction.
		var lockedUser uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id FROM users WHERE id=$1 FOR UPDATE`, userID).Scan(&lockedUser); err != nil {
			return err
		}
		var owned int
		if err := tx.QueryRow(ctx, `SELECT 1 FROM applications WHERE id=$1 AND user_id=$2`, appID, userID).Scan(&owned); err != nil {
			return httpx.NotFound("application not found")
		}
		var used int64
		if err := tx.QueryRow(ctx, `SELECT COALESCE(SUM(size_bytes), 0) FROM attachments WHERE user_id=$1`, userID).Scan(&used); err != nil {
			return err
		}
		if used+int64(len(data)) > s.quotaBytes {
			return httpx.Conflict("quota_exceeded", "attachment storage quota exceeded")
		}
		var err error
		created, err = scanAttachment(tx.QueryRow(ctx, `INSERT INTO attachments
			(id, user_id, application_id, filename, content_type, size_bytes, object_key, created_at)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING `+attachmentCols,
			uuid.New(), userID, appID, filename, contentType, len(data), key, time.Now().UTC()))
		return err
	})
	if err != nil {
		_ = s.store.Delete(context.WithoutCancel(ctx), key)
		if httpx.IsSQLState(err, "23503") {
			return Attachment{}, httpx.NotFound("application not found")
		}
		return Attachment{}, err
	}
	return created, nil
}

func (s *Service) inTx(ctx context.Context, fn func(pgx.Tx) error) error {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) Get(ctx context.Context, userID, id uuid.UUID) (Attachment, error) {
	a, err := scanAttachment(s.pool.QueryRow(ctx, `SELECT `+attachmentCols+` FROM attachments WHERE id=$1 AND user_id=$2`, id, userID))
	if err == pgx.ErrNoRows {
		return Attachment{}, httpx.NotFound("file not found")
	}
	return a, err
}

func (s *Service) List(ctx context.Context, userID uuid.UUID, appID *uuid.UUID, cursor string, limit int) (httpx.Page[Attachment], error) {
	if appID != nil {
		if err := httpx.RequireOwnedApplication(ctx, s.pool, userID, *appID); err != nil {
			return httpx.Page[Attachment]{}, err
		}
	}
	cur, err := httpx.ParseCursor(cursor)
	if err != nil {
		return httpx.Page[Attachment]{}, err
	}
	query := `SELECT ` + attachmentCols + ` FROM attachments WHERE user_id=$1`
	args := []any{userID}
	if appID != nil {
		args = append(args, *appID)
		query += ` AND application_id=$` + strconv.Itoa(len(args))
	}
	if cur.ID != uuid.Nil {
		args = append(args, cur.Time, cur.ID)
		p := len(args)
		query += ` AND (created_at < $` + strconv.Itoa(p-1) + ` OR (created_at = $` + strconv.Itoa(p-1) + ` AND id < $` + strconv.Itoa(p) + `))`
	}
	args = append(args, limit+1)
	rows, err := s.pool.Query(ctx, query+` ORDER BY created_at DESC, id DESC LIMIT $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		return httpx.Page[Attachment]{}, err
	}
	defer rows.Close()
	items := make([]Attachment, 0)
	for rows.Next() {
		a, err := scanAttachment(rows)
		if err != nil {
			return httpx.Page[Attachment]{}, err
		}
		items = append(items, a)
	}
	if err := rows.Err(); err != nil {
		return httpx.Page[Attachment]{}, err
	}
	page := httpx.Page[Attachment]{Items: items}
	if len(items) > limit {
		page.Items = items[:limit]
		last := page.Items[len(page.Items)-1]
		next := httpx.EncodeCursor(httpx.Cursor{Time: last.CreatedAt, ID: last.ID})
		page.NextCursor = &next
	}
	return page, nil
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	var key string
	err := s.pool.QueryRow(ctx, `SELECT object_key FROM attachments WHERE id=$1 AND user_id=$2`, id, userID).Scan(&key)
	if err == pgx.ErrNoRows {
		return httpx.NotFound("file not found")
	}
	if err != nil {
		return err
	}
	if err := s.store.Delete(ctx, key); err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx, `DELETE FROM attachments WHERE id=$1 AND user_id=$2`, id, userID)
	return err
}
