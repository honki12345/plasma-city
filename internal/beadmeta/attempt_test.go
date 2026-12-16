package beadmeta

import "testing"

func TestRetryAttemptValuePrefersTheRetryKeyAndFallsBackForLegacyBeads(t *testing.T) {
	cases := []struct {
		name string
		meta map[string]string
		want string
	}{
		{"new bead in a loop", map[string]string{"pc.retry_attempt": "1", "pc.attempt": "3", "pc.iteration": "3"}, "1"},
		{"v1.4.2 bead", map[string]string{"pc.attempt": "2"}, "2"},
		{"pre-key v1.5.0 body bead", map[string]string{"pc.attempt": "1", "pc.iteration": "3"}, "1"},
		{"no counters", map[string]string{}, ""},
	}
	for _, tc := range cases {
		if got := RetryAttemptValue(tc.meta); got != tc.want {
			t.Errorf("%s: RetryAttemptValue = %q, want %q", tc.name, got, tc.want)
		}
	}
	if got := RetryAttemptNumber(map[string]string{"pc.attempt": "x"}); got != 0 {
		t.Errorf("RetryAttemptNumber(non-numeric) = %d, want 0", got)
	}
}

func TestStampRetryAttemptKeepsTheIterationInGCAttempt(t *testing.T) {
	inLoop := map[string]string{"pc.iteration": "3"}
	StampRetryAttempt(inLoop, 2)
	if inLoop["pc.retry_attempt"] != "2" || inLoop["pc.attempt"] != "3" {
		t.Errorf("in a loop: got retry_attempt=%q attempt=%q, want 2 and 3", inLoop["pc.retry_attempt"], inLoop["pc.attempt"])
	}
	topLevel := map[string]string{}
	StampRetryAttempt(topLevel, 2)
	if topLevel["pc.retry_attempt"] != "2" || topLevel["pc.attempt"] != "2" {
		t.Errorf("top level: got retry_attempt=%q attempt=%q, want 2 and 2", topLevel["pc.retry_attempt"], topLevel["pc.attempt"])
	}
}
