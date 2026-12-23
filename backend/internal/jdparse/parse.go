package jdparse

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/net/html"
)

type Result struct {
	Company        string `json:"company"`
	Position       string `json:"position"`
	JobURL         string `json:"jobUrl"`
	JobDescription string `json:"jobDescription"`
}

type lookupFunc func(ctx context.Context, host string) ([]net.IP, error)

type Parser struct {
	lookup  lookupFunc
	client  *http.Client
	timeout time.Duration
}

var cgnat = mustCIDR("100.64.0.0/10")

func mustCIDR(s string) *net.IPNet {
	_, n, err := net.ParseCIDR(s)
	if err != nil {
		panic(err)
	}
	return n
}

func New() *Parser {
	p := &Parser{
		lookup: func(ctx context.Context, host string) ([]net.IP, error) {
			return net.DefaultResolver.LookupIP(ctx, "ip", host)
		},
		timeout: 10 * time.Second,
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	transport := &http.Transport{
		Proxy:                  nil,
		TLSHandshakeTimeout:    5 * time.Second,
		ResponseHeaderTimeout:  8 * time.Second,
		MaxResponseHeaderBytes: 64 << 10,
		DisableCompression:     true,
	}
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		ips, err := p.resolvePublic(ctx, host)
		if err != nil {
			return nil, err
		}
		var lastErr error
		for _, ip := range ips {
			conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if err == nil {
				return conn, nil
			}
			lastErr = err
		}
		return nil, lastErr
	}
	p.client = &http.Client{
		Transport: transport,
		Timeout:   p.timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			_, err := p.validateURL(req.Context(), req.URL.String())
			return err
		},
	}
	return p
}

func isPublicIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsUnspecified() || ip.IsMulticast() || cgnat.Contains(ip) {
		return false
	}
	return true
}

func (p *Parser) resolvePublic(ctx context.Context, host string) ([]net.IP, error) {
	if strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".localhost") {
		return nil, errors.New("localhost is not allowed")
	}
	if literal := net.ParseIP(strings.Trim(host, "[]")); literal != nil {
		if !isPublicIP(literal) {
			return nil, errors.New("private or non-public IP address is not allowed")
		}
		return []net.IP{literal}, nil
	}
	lookupCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ips, err := p.lookup(lookupCtx, host)
	if err != nil || len(ips) == 0 {
		return nil, fmt.Errorf("cannot resolve host: %w", err)
	}
	// Reject mixed answers so DNS rebinding cannot rotate to an internal address.
	for _, ip := range ips {
		if !isPublicIP(ip) {
			return nil, errors.New("host resolves to a private or non-public IP address")
		}
	}
	return ips, nil
}

func (p *Parser) validateURL(ctx context.Context, raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || len(raw) > 2048 {
		return nil, errors.New("url must be a public http(s) URL without credentials")
	}
	if _, err := p.resolvePublic(ctx, u.Hostname()); err != nil {
		return nil, err
	}
	return u, nil
}

func (p *Parser) ParseURL(ctx context.Context, raw string) (Result, error) {
	u, err := p.validateURL(ctx, raw)
	if err != nil {
		return Result{}, fmt.Errorf("invalid job URL: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return Result{}, err
	}
	req.Header.Set("User-Agent", "OfferLog-JD-Parser/2.0")
	req.Header.Set("Accept", "text/html, text/plain;q=0.9")
	resp, err := p.client.Do(req)
	if err != nil {
		return Result{}, fmt.Errorf("fetch job URL failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return Result{}, fmt.Errorf("job URL returned HTTP %d", resp.StatusCode)
	}
	mediaType, _, _ := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if mediaType != "text/html" && mediaType != "text/plain" {
		return Result{}, fmt.Errorf("unsupported job page content type %q", mediaType)
	}
	const maxBytes = 2 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return Result{}, err
	}
	if len(data) > maxBytes {
		return Result{}, errors.New("job page exceeds 2 MiB limit")
	}
	if !utf8.Valid(data) {
		return Result{}, errors.New("job page is not valid UTF-8 text")
	}
	if mediaType == "text/plain" {
		res := ParseText(string(data))
		res.JobURL = u.String()
		return res, nil
	}
	title, heading, bodyText := extractHTML(data)
	res := parseFields(bodyText, title, heading)
	res.JobURL = u.String()
	res.JobDescription = bodyText
	return res, nil
}

// atSeparator matches on the original string: lowercasing first can change byte
// lengths (e.g. "İ") and make the resulting offsets invalid.
var atSeparator = regexp.MustCompile(`(?i) at `)

func ParseText(raw string) Result {
	cleaned := normalizeLines(raw)
	return parseFields(cleaned, "", "")
}

func parseFields(text, title, heading string) Result {
	res := Result{JobDescription: text}
	var lines []string
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		lower := strings.ToLower(line)
		for _, key := range []string{"company:", "company：", "公司:", "公司：", "employer:", "employer："} {
			if strings.HasPrefix(lower, key) && strings.TrimSpace(line[len(key):]) != "" {
				res.Company = strings.TrimSpace(line[len(key):])
			}
		}
		for _, key := range []string{"position:", "position：", "title:", "title：", "role:", "role：", "职位:", "职位：", "岗位:", "岗位："} {
			if strings.HasPrefix(lower, key) && strings.TrimSpace(line[len(key):]) != "" {
				res.Position = strings.TrimSpace(line[len(key):])
			}
		}
		lines = append(lines, line)
	}
	if res.Position != "" && res.Company != "" {
		return clampResult(res)
	}

	candidate := heading
	if candidate == "" && len(lines) > 0 {
		candidate = lines[0]
	}
	if candidate == "" {
		candidate = title
	}
	if loc := atSeparator.FindStringIndex(candidate); loc != nil && loc[0] > 0 {
		if res.Position == "" {
			res.Position = strings.TrimSpace(candidate[:loc[0]])
		}
		if res.Company == "" {
			res.Company = strings.TrimSpace(candidate[loc[1]:])
		}
	} else {
		parts := splitTitle(candidate)
		if res.Position == "" && len(parts) > 0 {
			res.Position = parts[0]
		}
		if res.Company == "" {
			for _, part := range afterFirst(parts) {
				if !strings.EqualFold(part, res.Position) && !isJobBoardName(part) {
					res.Company = part
					break
				}
			}
		}
	}

	if res.Company == "" {
		for _, part := range afterFirst(splitTitle(title)) {
			if !strings.EqualFold(part, res.Position) && !isJobBoardName(part) {
				res.Company = part
				break
			}
		}
	}
	if res.Company == "" && len(lines) > 1 && !strings.ContainsAny(lines[0], ":：") {
		next := lines[1]
		if len(next) <= 120 && !strings.ContainsAny(next, ":：") {
			res.Company = next
		}
	}
	return clampResult(res)
}

// afterFirst returns everything after the first part. Pasted text has no page
// title, so parts may be empty and must not be sliced unconditionally.
func afterFirst(parts []string) []string {
	if len(parts) == 0 {
		return nil
	}
	return parts[1:]
}

func isJobBoardName(s string) bool {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "linkedin", "indeed", "glassdoor", "greenhouse", "lever", "jobs":
		return true
	}
	return false
}

func splitTitle(title string) []string {
	parts := strings.FieldsFunc(title, func(r rune) bool {
		return r == '|' || r == '—' || r == '–'
	})
	if len(parts) <= 1 {
		parts = strings.Split(title, " - ")
	}
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func clampResult(res Result) Result {
	if len([]rune(res.Company)) > 300 {
		res.Company = string([]rune(res.Company)[:300])
	}
	if len([]rune(res.Position)) > 300 {
		res.Position = string([]rune(res.Position)[:300])
	}
	if len([]rune(res.JobDescription)) > 100000 {
		res.JobDescription = string([]rune(res.JobDescription)[:100000])
	}
	return res
}

func normalizeLines(raw string) string {
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	lines := make([]string, 0)
	for _, line := range strings.Split(raw, "\n") {
		if line = strings.Join(strings.Fields(line), " "); line != "" {
			lines = append(lines, line)
		}
	}
	return strings.Join(lines, "\n")
}

func extractHTML(data []byte) (title, heading, text string) {
	doc, err := html.Parse(bytes.NewReader(data))
	if err != nil {
		return "", "", ""
	}
	stack := []*html.Node{doc}
	var chunks []string
	visited := 0
	for len(stack) > 0 && visited < 50000 {
		n := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		visited++
		if n.Type == html.ElementNode {
			switch n.Data {
			case "script", "style", "noscript", "svg", "template":
				continue
			}
		}
		if n.Type == html.TextNode {
			if s := strings.Join(strings.Fields(n.Data), " "); s != "" {
				chunks = append(chunks, s)
				parentTag := ""
				if n.Parent != nil {
					parentTag = n.Parent.Data
				}
				if parentTag == "title" {
					title += s
				}
				if (parentTag == "h1" || parentTag == "h2") && heading == "" {
					heading = s
				}
			}
		}
		for child := n.LastChild; child != nil; child = child.PrevSibling {
			stack = append(stack, child)
		}
	}
	return strings.TrimSpace(title), strings.TrimSpace(heading), normalizeLines(strings.Join(chunks, "\n"))
}
