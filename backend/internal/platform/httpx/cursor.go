package httpx

import (
	"time"

	"github.com/google/uuid"
)

type Cursor struct {
	Time time.Time `json:"t"`
	ID   uuid.UUID `json:"id"`
}

func ParseCursor(raw string) (Cursor, error) {
	var c Cursor
	if raw == "" {
		return c, nil
	}
	if err := DecodeCursor(raw, &c); err != nil {
		return Cursor{}, err
	}
	if c.ID == uuid.Nil || c.Time.IsZero() {
		return Cursor{}, BadRequest("invalid_cursor", "cursor is incomplete")
	}
	return c, nil
}
