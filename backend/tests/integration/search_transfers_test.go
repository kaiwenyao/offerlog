package integration_test

import (
	"encoding/csv"
	"net/url"
	"strings"
	"testing"
)

func TestSearchAndCSVRoundTripAndAtomicImport(t *testing.T) {
	f := newSystemFixture(t, nil)
	alice := registerClient(t, f, "search-a")
	bob := registerClient(t, f, "search-b")

	mk := func(company, notes string) string {
		w := alice.do("POST", "/api/applications", map[string]any{
			"company": company, "position": "Backend Engineer", "notes": notes,
		}, true)
		if w.Code != 201 {
			t.Fatal(w.Body.String())
		}
		return strField(decodeMap(t, w), "id")
	}
	idPercent := mk("100% Real Co", "unique-needle-phrase")
	mk("Plain Co", "other notes")
	bob.do("POST", "/api/applications", map[string]any{
		"company": "100% Bob Secret", "position": "Backend Engineer", "notes": "unique-needle-phrase",
	}, true)

	// Search matches literal %, notes, and never returns another user's rows.
	for _, q := range []string{"unique-needle-phrase", "100%"} {
		w := alice.do("GET", "/api/search?q="+url.QueryEscape(q), nil, false)
		if w.Code != 200 {
			t.Fatalf("search failed: %d %s", w.Code, w.Body.String())
		}
		items := decodeMap(t, w)["items"].([]any)
		if len(items) != 1 || strField(items[0].(map[string]any), "id") != idPercent {
			t.Fatalf("search q=%q returned wrong items: %v", q, items)
		}
	}
	if w := alice.do("GET", "/api/search?q=", nil, false); w.Code != 400 {
		t.Fatalf("empty search got %d", w.Code)
	}
	if w := alice.do("GET", "/api/search?q=a&status=BOGUS", nil, false); w.Code != 400 {
		t.Fatalf("invalid search status got %d", w.Code)
	}

	// Export escapes formulas and never exports Bob's data.
	formulaCompany := "=HYPERLINK(\"http://evil\")"
	mk(formulaCompany, "formula test")
	exp := alice.do("GET", "/api/transfers/export", nil, false)
	if exp.Code != 200 || !strings.Contains(exp.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("export response: %d %s", exp.Code, exp.Header().Get("Content-Type"))
	}
	records, err := csv.NewReader(strings.NewReader(exp.Body.String())).ReadAll()
	if err != nil || len(records) != 4 {
		t.Fatalf("CSV records len=%d err=%v: %s", len(records), err, exp.Body.String())
	}
	foundEscaped := false
	for _, row := range records[1:] {
		if strings.Contains(row[0], "Bob") {
			t.Fatalf("Bob's company appeared in Alice's export: %v", row)
		}
		if strings.Contains(row[0], "HYPERLINK") {
			foundEscaped = strings.HasPrefix(row[0], "'=")
		}
	}
	if !foundEscaped {
		t.Fatalf("formula cell was not escaped: %s", exp.Body.String())
	}

	// Valid CSV import creates APPLIED apps with initial history in one batch.
	validCSV := "company,position,job_url,notes\n" +
		"CSV One,Backend,https://example.com/1,first\n" +
		"CSV Two,Frontend,,second\n"
	w := uploadBytes(alice, "/api/transfers/import", "import.csv", "text/csv", []byte(validCSV))
	if w.Code != 201 {
		t.Fatalf("valid CSV import got %d: %s", w.Code, w.Body.String())
	}
	for _, company := range []string{"CSV One", "CSV Two"} {
		sr := alice.do("GET", "/api/search?q="+url.QueryEscape(company), nil, false)
		items := decodeMap(t, sr)["items"].([]any)
		if len(items) != 1 {
			t.Fatalf("imported company %s not searchable: %v", company, items)
		}
		m := items[0].(map[string]any)
		if m["status"] != "APPLIED" {
			t.Fatalf("imported status not APPLIED: %v", m)
		}
		hist := decodeMap(t, alice.do("GET", "/api/applications/"+m["id"].(string)+"/status-history", nil, false))["items"].([]any)
		if len(hist) != 1 || hist[0].(map[string]any)["fromStatus"] != nil {
			t.Fatalf("import history missing initial row: %v", hist)
		}
	}

	beforeCount := len(decodeMap(t, alice.do("GET", "/api/applications?limit=100", nil, false))["items"].([]any))
	// Forbidden status column and invalid row 2 must both leave zero new rows.
	badCSV := []string{
		"company,position,status\nSneak,Role,OFFER\n",
		"company,position\nFirst Valid,Role\n,Missing Company\n",
	}
	for _, body := range badCSV {
		if w := uploadBytes(alice, "/api/transfers/import", "bad.csv", "text/csv", []byte(body)); w.Code != 400 {
			t.Fatalf("bad CSV import got %d: %s", w.Code, w.Body.String())
		}
	}
	afterCount := len(decodeMap(t, alice.do("GET", "/api/applications?limit=100", nil, false))["items"].([]any))
	if afterCount != beforeCount {
		t.Fatalf("failed CSV import partially inserted rows: before=%d after=%d", beforeCount, afterCount)
	}
}
