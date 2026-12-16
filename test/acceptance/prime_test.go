//go:build acceptance_a

// Prime command acceptance tests.
//
// These exercise pc prime as a black box: agent name resolution,
// prompt template rendering, PC_AGENT env fallback, hook mode,
// and the default prompt fallback when no agent or city matches.
package acceptance_test

import (
	"strings"
	"testing"

	helpers "github.com/honki12345/plasma-city/test/acceptance/helpers"
)

func TestPrimeTutorialCity(t *testing.T) {
	c := helpers.NewCity(t, testEnv)
	c.InitNoStart("claude")

	t.Run("NoArgs_ReturnsPrompt", func(t *testing.T) {
		out, err := c.GC("prime")
		if err != nil {
			t.Fatalf("pc prime failed: %v\n%s", err, out)
		}
		// Tutorial city may not have agents with templates, so default prompt is fine.
		if strings.TrimSpace(out) == "" {
			t.Fatal("pc prime produced empty output")
		}
	})
}

func TestPrimeNoCityContext(t *testing.T) {
	emptyDir := t.TempDir()
	out, err := helpers.RunGC(testEnv, emptyDir, "prime")
	if err != nil {
		t.Fatalf("pc prime from non-city dir failed: %v\n%s", err, out)
	}
	if !strings.Contains(out, "# Plasma City Agent") {
		t.Errorf("expected default prompt from non-city dir, got:\n%s", out)
	}
}

func TestPrimeDefaultPromptContent(t *testing.T) {
	emptyDir := t.TempDir()
	out, err := helpers.RunGC(testEnv, emptyDir, "prime")
	if err != nil {
		t.Fatalf("pc prime failed: %v\n%s", err, out)
	}
	// The default prompt should mention the key claim/read/close commands.
	for _, expected := range []string{"pc hook --claim --json", "bd show", "bd close"} {
		if !strings.Contains(out, expected) {
			t.Errorf("default prompt should mention %q, got:\n%s", expected, out)
		}
	}
	if strings.Contains(out, "bd ready") {
		t.Errorf("default prompt should use hook claim protocol instead of bd ready, got:\n%s", out)
	}
}
