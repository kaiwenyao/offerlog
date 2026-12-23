package transfers

import "testing"

func TestSafeCSVCell(t *testing.T) {
	for _, bad := range []string{"=1+1", "+SUM(A1)", "-2+3", "@cmd", "  =cmd"} {
		if got := safeCSVCell(bad); got[0] != '\'' {
			t.Errorf("formula cell %q not escaped: %q", bad, got)
		}
	}
	if got := safeCSVCell("Acme Corp"); got != "Acme Corp" {
		t.Errorf("ordinary company modified: %q", got)
	}
}
