package files

import "testing"

func TestPreviewContentType(t *testing.T) {
	cases := map[string]string{
		"application/pdf":    "application/pdf",
		"image/png":          "image/png",
		"image/jpeg":         "image/jpeg",
		"image/webp":         "image/webp",
		"text/plain":         "text/plain; charset=utf-8",
		"text/markdown":      "text/plain; charset=utf-8",
		"application/msword": "",
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document": "",
		"text/html":     "",
		"image/svg+xml": "",
	}
	for in, want := range cases {
		if got := previewContentType(in); got != want {
			t.Errorf("previewContentType(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestValidateFileContentMagicAndType(t *testing.T) {
	if _, err := validateFileContent("x.pdf", "application/pdf", []byte("MZ not a pdf")); err == nil {
		t.Fatal("PDF extension with executable content accepted")
	}
	if _, err := validateFileContent("x.txt", "text/plain", []byte("a\x00b")); err == nil {
		t.Fatal("NUL binary in txt accepted")
	}
	if _, err := validateFileContent("x.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", []byte("not a zip")); err == nil {
		t.Fatal("non-zip docx accepted")
	}
	if got, err := validateFileContent("x.docx", "application/octet-stream", []byte{'P', 'K', 3, 4, 1, 2}); err != nil || got != "application/vnd.openxmlformats-officedocument.wordprocessingml.document" {
		t.Fatalf("valid zip-based docx rejected: %s %v", got, err)
	}
	if got, err := validateFileContent("x.txt", "application/zip", []byte("plain text")); err != nil || got != "text/plain" {
		t.Fatalf("declared MIME should not break valid plain text: %s %v", got, err)
	}
}
