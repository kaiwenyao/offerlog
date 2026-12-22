package jdparse

import (
	"context"
	"net"
	"testing"
)

func TestParseTextFormats(t *testing.T) {
	cases := []struct {
		in      string
		company string
		pos     string
	}{
		{"Company: Acme Corp\nPosition: Staff Backend Engineer\nGo and PostgreSQL", "Acme Corp", "Staff Backend Engineer"},
		{"公司：示例科技\n职位：后端工程师\n职责：写代码", "示例科技", "后端工程师"},
		{"Staff Engineer at Example Labs\nBuild reliable systems", "Example Labs", "Staff Engineer"},
		{"Backend Engineer | Widgets Inc | LinkedIn\nRequirements: Go", "Widgets Inc", "Backend Engineer"},
	}
	for _, tc := range cases {
		got := ParseText(tc.in)
		if got.Company != tc.company || got.Position != tc.pos {
			t.Errorf("ParseText(%q) = company=%q position=%q", tc.in, got.Company, got.Position)
		}
		if got.JobURL != "" || got.JobDescription == "" {
			t.Errorf("unexpected URL or empty description: %+v", got)
		}
	}
}

func TestParseTextWithoutTitleDoesNotPanic(t *testing.T) {
	cases := []struct{ in, company, pos string }{
		{"", "", ""},
		{"后端工程师", "", "后端工程师"},
		{"职位：后端工程师\n要求 Go", "", "后端工程师"},
		{"后端工程师\n负责：服务开发", "", "后端工程师"},
		{"İİİİİ at X", "X", "İİİİİ"},
	}
	for _, tc := range cases {
		got := ParseText(tc.in)
		if got.Company != tc.company || got.Position != tc.pos {
			t.Errorf("ParseText(%q) = company=%q position=%q", tc.in, got.Company, got.Position)
		}
	}
	// No labels at all: only require that a position suggestion comes back.
	if got := ParseText("后端工程师\n负责服务开发"); got.Position != "后端工程师" {
		t.Errorf("unlabelled text: position=%q", got.Position)
	}
	// A URL page may have neither a <title> nor any text.
	if got := parseFields("", "", ""); got.Company != "" || got.Position != "" {
		t.Errorf("empty page: %+v", got)
	}
}

func TestSSRFValidationTable(t *testing.T) {
	p := New()
	p.lookup = func(ctx context.Context, host string) ([]net.IP, error) {
		return []net.IP{net.ParseIP("8.8.8.8")}, nil
	}
	bad := []string{
		"http://127.0.0.1/job", "http://10.0.0.1/", "http://172.16.1.1/", "http://192.168.1.1/",
		"http://169.254.169.254/latest/meta-data", "http://0.0.0.0/", "http://100.64.1.1/",
		"http://[::1]/", "http://[fc00::1]/", "http://[::ffff:127.0.0.1]/", "http://localhost/job",
		"http://sub.localhost/job", "file:///etc/passwd", "ftp://example.com/a", "http://user:pass@example.com/",
	}
	for _, raw := range bad {
		if _, err := p.validateURL(context.Background(), raw); err == nil {
			t.Errorf("SSRF URL accepted: %s", raw)
		}
	}

	// Mixed public/private DNS responses are rejected.
	p.lookup = func(ctx context.Context, host string) ([]net.IP, error) {
		return []net.IP{net.ParseIP("8.8.8.8"), net.ParseIP("10.1.2.3")}, nil
	}
	if _, err := p.validateURL(context.Background(), "https://rebind.example/job"); err == nil {
		t.Fatal("mixed DNS answer accepted")
	}

	p.lookup = func(ctx context.Context, host string) ([]net.IP, error) {
		return []net.IP{net.ParseIP("8.8.8.8")}, nil
	}
	if _, err := p.validateURL(context.Background(), "https://jobs.example.com/123"); err != nil {
		t.Fatalf("public URL rejected: %v", err)
	}
}

func TestExtractHTMLSkipsScripts(t *testing.T) {
	title, heading, text := extractHTML([]byte(`<html><head><title>Engineer | Acme</title><style>.x{}</style></head><body><h1>Staff Engineer</h1><script>alert(1)</script><p>Go and SQL</p></body></html>`))
	if title != "Engineer | Acme" || heading != "Staff Engineer" || text != "Engineer | Acme\nStaff Engineer\nGo and SQL" {
		t.Fatalf("unexpected extraction: title=%q heading=%q text=%q", title, heading, text)
	}
	res := parseFields(text, title, heading)
	if res.Company != "Acme" || res.Position != "Staff Engineer" {
		t.Fatalf("unexpected fields: %+v", res)
	}
}
