package files

import (
	"bytes"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

type HTTPHandler struct {
	service *Service
}

func NewHTTPHandler(service *Service) *HTTPHandler { return &HTTPHandler{service: service} }

func (h *HTTPHandler) RegisterApplication(r *gin.RouterGroup) {
	r.POST("/applications/:id/files", h.upload)
}

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.GET("/files", h.list)
	r.GET("/files/:fileId", h.get)
	r.GET("/files/:fileId/download", h.download)
	r.GET("/files/:fileId/preview", h.preview)
	r.DELETE("/files/:fileId", h.delete)
}

func (h *HTTPHandler) upload(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	appID, err := httpx.UUIDParam(c, "id")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, h.service.maxFileBytes+(1<<20))
	if err := c.Request.ParseMultipartForm(h.service.maxFileBytes); err != nil {
		httpx.Fail(c, httpx.BadRequest("invalid_multipart", "multipart file upload is invalid or too large"))
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		httpx.Fail(c, httpx.BadRequest("missing_file", "multipart field 'file' is required"))
		return
	}
	defer file.Close()
	if header.Size > h.service.maxFileBytes {
		httpx.Fail(c, httpx.BadRequest("file_too_large", "file exceeds maximum size"))
		return
	}
	created, err := h.service.Upload(c.Request.Context(), userID, appID, header.Filename, header.Header.Get("Content-Type"), file)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

func (h *HTTPHandler) list(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	limit, err := httpx.Limit(c)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	appID, err := httpx.OptionalUUIDQuery(c, "applicationId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	page, err := h.service.List(c.Request.Context(), userID, appID, c.Query("cursor"), limit)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

func (h *HTTPHandler) get(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	fileID, err := httpx.UUIDParam(c, "fileId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	a, err := h.service.Get(c.Request.Context(), userID, fileID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.JSON(http.StatusOK, a)
}

func (h *HTTPHandler) download(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	fileID, err := httpx.UUIDParam(c, "fileId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	a, err := h.service.Get(c.Request.Context(), userID, fileID)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var key string
	if err := h.service.pool.QueryRow(c.Request.Context(), `SELECT object_key FROM attachments WHERE id=$1 AND user_id=$2`, fileID, userID).Scan(&key); errors.Is(err, pgx.ErrNoRows) {
		httpx.Fail(c, httpx.NotFound("file not found"))
		return
	} else if err != nil {
		httpx.Fail(c, err)
		return
	}
	rc, err := h.service.store.Get(c.Request.Context(), key)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	defer rc.Close()
	c.Header("Content-Type", a.ContentType)
	c.Header("Content-Length", strconv.FormatInt(a.SizeBytes, 10))
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": a.Filename}))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Status(http.StatusOK)
	_, _ = io.Copy(c.Writer, rc)
}

// previewContentType returns a safe inline MIME type, or "" for formats that
// browsers cannot render natively and safely on the application origin.
func previewContentType(stored string) string {
	base := strings.ToLower(strings.TrimSpace(strings.Split(stored, ";")[0]))
	switch base {
	case "application/pdf", "image/png", "image/jpeg", "image/webp":
		return base
	case "text/plain", "text/markdown":
		return "text/plain; charset=utf-8"
	default:
		return ""
	}
}

// preview serves an owned attachment inline (for PDF iframes, <img>, and text
// fetches) with HTTP Range support for browser PDF viewers.
func (h *HTTPHandler) preview(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	fileID, err := httpx.UUIDParam(c, "fileId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	var filename, contentType, key string
	var size int64
	var created time.Time
	err = h.service.pool.QueryRow(c.Request.Context(), `SELECT filename, content_type, size_bytes, object_key, created_at
		FROM attachments WHERE id=$1 AND user_id=$2`, fileID, userID).
		Scan(&filename, &contentType, &size, &key, &created)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Fail(c, httpx.NotFound("file not found"))
		return
	}
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	inlineType := previewContentType(contentType)
	if inlineType == "" {
		httpx.Fail(c, httpx.BadRequest("preview_not_supported", "this file type cannot be previewed inline; please download it"))
		return
	}
	rc, err := h.service.store.Get(c.Request.Context(), key)
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, size+1))
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Header("Content-Type", inlineType)
	c.Header("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": filename}))
	c.Header("X-Content-Type-Options", "nosniff")
	http.ServeContent(c.Writer, c.Request, filename, created, bytes.NewReader(data))
}

func (h *HTTPHandler) delete(c *gin.Context) {
	userID, ok := httpx.UserIDFrom(c.Request.Context())
	if !ok {
		httpx.Fail(c, httpx.Unauthorized("sign in required"))
		return
	}
	fileID, err := httpx.UUIDParam(c, "fileId")
	if err != nil {
		httpx.Fail(c, err)
		return
	}
	if err := h.service.Delete(c.Request.Context(), userID, fileID); err != nil {
		httpx.Fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
