package files

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLocalStoreRoundTripAndTraversalSafety(t *testing.T) {
	dir := t.TempDir()
	store, err := NewLocalStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := store.Put(ctx, "u/a/file.txt", []byte("hello"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	rc, err := store.Get(ctx, "u/a/file.txt")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(rc)
	rc.Close()
	if string(b) != "hello" {
		t.Fatalf("got %q", b)
	}
	if err := store.Delete(ctx, "u/a/file.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "u/a/file.txt")); !os.IsNotExist(err) {
		t.Fatalf("file not deleted: %v", err)
	}
	if err := store.Put(ctx, "../../../outside.txt", []byte("x"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	p, err := store.path("../../../outside.txt")
	if err != nil {
		t.Fatal(err)
	}
	rel, err := filepath.Rel(dir, p)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		t.Fatalf("object key escaped store root: %s", p)
	}
}

func TestCleanFilename(t *testing.T) {
	if _, err := cleanFilename("resume.pdf"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "evil.exe", "page.svg", "x.sh"} {
		if _, err := cleanFilename(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}
