package bootstrap

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func findOpenAPI(t *testing.T) string {
	t.Helper()
	_, file, _, _ := runtime.Caller(0)
	dir := filepath.Dir(file)
	for i := 0; i < 8; i++ {
		candidate := filepath.Join(dir, "api", "openapi.yaml")
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
		dir = filepath.Dir(dir)
	}
	t.Fatal("api/openapi.yaml not found upward from test package")
	return ""
}

func normalizeGinPath(p string) string {
	parts := strings.Split(p, "/")
	for i, part := range parts {
		if strings.HasPrefix(part, ":") {
			parts[i] = "{" + strings.TrimPrefix(part, ":") + "}"
		}
	}
	return strings.Join(parts, "/")
}

func TestOpenAPIPathsMatchRouterExactly(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	app, err := New(t.Context(), Config{
		DatabaseURL: dsn, PublicBase: "http://testserver.local", AppTimezone: "UTC",
		CSRFSecret: "route-test-secret", RegistrationOpen: true,
		ObjectStoreProvider: "local", ObjectStoreLocalDir: t.TempDir(),
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()

	gin.SetMode(gin.TestMode)
	actual := map[string]bool{}
	for _, r := range app.Router.Routes() {
		actual[r.Method+" "+normalizeGinPath(r.Path)] = true
	}

	data, err := os.ReadFile(findOpenAPI(t))
	if err != nil {
		t.Fatal(err)
	}
	expected := map[string]bool{}
	inPaths := false
	currentPath := ""
	scanner := bufio.NewScanner(bytes.NewReader(data))
	for scanner.Scan() {
		line := scanner.Text()
		if line == "paths:" {
			inPaths = true
			continue
		}
		if !inPaths {
			continue
		}
		if line != "" && !strings.HasPrefix(line, " ") {
			inPaths = false
			continue
		}
		if strings.HasPrefix(line, "  ") && !strings.HasPrefix(line, "    ") && strings.HasSuffix(line, ":") {
			raw := strings.TrimSuffix(strings.TrimSpace(line), ":")
			if strings.HasPrefix(raw, "\"") {
				if unquoted, err := strconv.Unquote(raw); err == nil {
					raw = unquoted
				}
			}
			currentPath = raw
			continue
		}
		if currentPath != "" && strings.HasPrefix(line, "    ") && !strings.HasPrefix(line, "      ") && strings.HasSuffix(line, ":") {
			method := strings.ToUpper(strings.TrimSuffix(strings.TrimSpace(line), ":"))
			switch method {
			case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS":
				expected[method+" "+currentPath] = true
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}

	for route := range expected {
		if !actual[route] {
			t.Errorf("OpenAPI documents route missing from Gin router: %s", route)
		}
	}
	for route := range actual {
		if !expected[route] {
			t.Errorf("Gin route missing from OpenAPI: %s", route)
		}
	}
	if len(expected) < 40 {
		t.Fatal(fmt.Errorf("expected contract coverage looks too small: %d", len(expected)))
	}
}
