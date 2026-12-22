package jdparse

import (
	"net/http"
	"strings"

	"offerlog/backend/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type HTTPHandler struct {
	parser *Parser
}

func NewHTTPHandler(parser *Parser) *HTTPHandler {
	if parser == nil {
		parser = New()
	}
	return &HTTPHandler{parser: parser}
}

func (h *HTTPHandler) Register(r *gin.RouterGroup) {
	r.POST("/jd/parse", h.parse)
}

func (h *HTTPHandler) parse(c *gin.Context) {
	var in struct {
		URL  string `json:"url"`
		Text string `json:"text"`
	}
	if err := httpx.Decode(c, &in); err != nil {
		httpx.Fail(c, err)
		return
	}
	hasURL := strings.TrimSpace(in.URL) != ""
	hasText := strings.TrimSpace(in.Text) != ""
	if hasURL == hasText {
		httpx.Fail(c, httpx.BadRequest("invalid_input", "provide exactly one of url or text"))
		return
	}
	if len(in.Text) > 100000 {
		httpx.Fail(c, httpx.BadRequest("text_too_large", "text must not exceed 100000 bytes"))
		return
	}
	var res Result
	var err error
	if hasURL {
		res, err = h.parser.ParseURL(c.Request.Context(), strings.TrimSpace(in.URL))
	} else {
		res = ParseText(in.Text)
	}
	if err != nil {
		httpx.Fail(c, httpx.BadRequest("parse_failed", err.Error()))
		return
	}
	c.JSON(http.StatusOK, res)
}
