package files_test

import (
	"context"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"offerlog/backend/internal/files"

	"github.com/google/uuid"
)

func TestS3ObjectStoreIntegration(t *testing.T) {
	endpoint := os.Getenv("TEST_S3_ENDPOINT")
	if endpoint == "" {
		t.Skip("TEST_S3_ENDPOINT not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	bucket := "offerlog-test-" + strings.ReplaceAll(uuid.NewString(), "-", "")
	store, err := files.NewS3Store(ctx, files.S3Config{
		Endpoint: endpoint, Region: "us-east-1", Bucket: bucket,
		AccessKey: os.Getenv("TEST_S3_ACCESS_KEY"), SecretKey: os.Getenv("TEST_S3_SECRET_KEY"),
	})
	if err != nil {
		t.Fatalf("NewS3Store: %v", err)
	}
	key := "test/path/object.txt"
	want := []byte("s3 round trip payload")
	if err := store.Put(ctx, key, want, "text/plain"); err != nil {
		t.Fatalf("Put: %v", err)
	}
	rc, err := store.Get(ctx, key)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	got, err := io.ReadAll(rc)
	rc.Close()
	if err != nil || string(got) != string(want) {
		t.Fatalf("Get body = %q, %v", got, err)
	}
	if err := store.Delete(ctx, key); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if err := store.Delete(ctx, key); err != nil {
		t.Fatalf("idempotent Delete: %v", err)
	}
	if rc, err := store.Get(ctx, key); err == nil {
		rc.Close()
		t.Fatal("deleted object still readable")
	}
}
