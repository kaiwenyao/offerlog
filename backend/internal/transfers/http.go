package transfers

import (
	"bytes"
	"encoding/csv"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"offerlog/backend/internal/applications"
	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

const maxCSVBytes = 5 << 20
const maxCSVRows = 5000

type HTTPHandler struct {
	pool   *pgxpool.Pool
	appSvc *applications.Service
}

func NewHTTPHandler(pool *pgxpool.Pool, appSvc *applications.Service) *HTTPHandler {
	return &HTTPHandler{pool: pool, appSvc: appSvc}
}

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/transfers/export", h.export)
	r.POST("/transfers/import", h.importCSV)
}

// safeCSVCell prevents spreadsheet formula execution on exported user text.
func safeCSVCell(s string) string {
	trimmed := strings.TrimLeft(s, " \t\r\n")
	if trimmed == "" {
		return s
	}
	switch trimmed[0] {
	case '=', '+', '-', '@':
		return "'" + s
	}
	return s
}

func (h *HTTPHandler) export(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	query := `SELECT id, company, position, job_url, job_description, notes, current_status, status_changed_at, created_at, updated_at
		FROM applications WHERE user_id=$1`
	args := []any{userID}
	if raw := c.Query("status"); raw != "" {
		st := applications.Status(raw)
		if !st.Valid() {
			httpx.Fail(c, httpx.BadRequest("invalid_status", "unknown status filter"))
			return
		}
		query += ` AND current_status=$2`
		args = append(args, string(st))
	}
	query += ` ORDER BY created_at DESC, id DESC LIMIT 100001`
	rows, err := h.pool.Query(c.Request.Context(), query, args...)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	defer rows.Close()

	items := make([]applications.Application, 0)
	for rows.Next() {
		var a applications.Application
		if err := rows.Scan(&a.ID, &a.Company, &a.Position, &a.JobURL, &a.JobDescription, &a.Notes, &a.Status, &a.StatusChangedAt, &a.CreatedAt, &a.UpdatedAt); err != nil {
			httpx.Fail(c, err)
			return
		}
		items = append(items, a)
	}
	if err := rows.Err(); err != nil {
		httpx.Fail(c, err)
		return
	}
	if len(items) > 100000 {
		httpx.Fail(c, httpx.BadRequest("export_too_large", "export exceeds 100000 rows; narrow with status"))
		return
	}
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	_ = w.Write([]string{"company", "position", "job_url", "job_description", "notes"})
	for _, a := range items {
		_ = w.Write([]string{
			safeCSVCell(a.Company), safeCSVCell(a.Position), safeCSVCell(a.JobURL),
			safeCSVCell(a.JobDescription), safeCSVCell(a.Notes),
		})
	}
	w.Flush()
	if err := w.Error(); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="offerlog-applications.csv"`)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, "text/csv; charset=utf-8", buf.Bytes())
}

var allowedHeaders = map[string]bool{
	"company": true, "position": true, "job_url": true, "job_description": true, "notes": true,
}

func (h *HTTPHandler) importCSV(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxCSVBytes+(1<<20))
	if err := c.Request.ParseMultipartForm(maxCSVBytes); err != nil {
		httpx.Fail(c, httpx.BadRequest("invalid_csv", "CSV upload is invalid or exceeds 5 MiB"))
		return
	}
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		httpx.Fail(c, httpx.BadRequest("missing_file", "multipart field 'file' is required"))
		return
	}
	defer file.Close()
	if header.Size > maxCSVBytes {
		httpx.Fail(c, httpx.BadRequest("file_too_large", "CSV exceeds 5 MiB"))
		return
	}

	r := csv.NewReader(file)
	r.FieldsPerRecord = -1
	rawHeaders, err := r.Read()
	if errors.Is(err, io.EOF) {
		httpx.Fail(c, httpx.BadRequest("invalid_csv", "CSV is empty"))
		return
	}
	if err != nil {
		httpx.Fail(c, httpx.BadRequest("invalid_csv", "cannot parse CSV header"))
		return
	}
	colIndex := map[string]int{}
	for i, hname := range rawHeaders {
		name := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(hname, "\uFEFF")))
		if !allowedHeaders[name] {
			httpx.Fail(c, httpx.BadRequest("invalid_csv_header", "unsupported CSV column: "+name+"; status columns are not allowed"))
			return
		}
		if _, dup := colIndex[name]; dup {
			httpx.Fail(c, httpx.BadRequest("invalid_csv_header", "duplicate CSV column: "+name))
			return
		}
		colIndex[name] = i
	}
	if _, hasCompany := colIndex["company"]; !hasCompany {
		httpx.Fail(c, httpx.BadRequest("invalid_csv_header", "CSV requires company and position columns"))
		return
	}
	if _, hasPosition := colIndex["position"]; !hasPosition {
		httpx.Fail(c, httpx.BadRequest("invalid_csv_header", "CSV requires company and position columns"))
		return
	}

	inputs := make([]applications.CreateInput, 0)
	field := func(row []string, name string) string {
		idx, ok := colIndex[name]
		if !ok {
			return ""
		}
		return row[idx]
	}
	for {
		row, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		line := len(inputs) + 2
		if err != nil {
			httpx.Fail(c, httpx.BadRequest("invalid_csv", "CSV row "+strconvItoa(line)+" is malformed"))
			return
		}
		if len(row) != len(rawHeaders) {
			httpx.Fail(c, httpx.BadRequest("invalid_csv", "CSV row "+strconvItoa(line)+" has wrong column count"))
			return
		}
		inputs = append(inputs, applications.CreateInput{
			Company: field(row, "company"), Position: field(row, "position"), JobURL: field(row, "job_url"),
			JobDescription: field(row, "job_description"), Notes: field(row, "notes"),
		})
		if len(inputs) > maxCSVRows {
			httpx.Fail(c, httpx.BadRequest("too_many_rows", "CSV exceeds 5000 data rows"))
			return
		}
	}
	if len(inputs) == 0 {
		httpx.Fail(c, httpx.BadRequest("empty_csv", "CSV contains no data rows"))
		return
	}
	created, err := h.appSvc.CreateBatch(c.Request.Context(), userID, inputs)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"created": len(created)})
}

func strconvItoa(n int) string {
	return strconv.Itoa(n)
}
