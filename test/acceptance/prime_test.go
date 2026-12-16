//go:build acceptance_a

// Prime command acceptance tests.
//
// These exercise pc prime as a black box: agent name resolution,
// prompt template rendering, PC_AGENT env fallback, hook mode,
// and the default prompt fallback when no agent or city matches.
package acceptance_test

import (
	"path/filepath"
	"strings"
	"testing"

	helpers "github.com/honki12345/plasma-city/test/acceptance/helpers"
)

func TestPrimeGastownCity(t *testing.T) {
	c := helpers.NewCity(t, testEnv)
	c.InitFromNoStart(filepath.Join(helpers.ExamplesDir(), "gastown"))

	t.Run("NamedAgent_OutputsRenderedPrompt", func(t *testing.T) {
		out, err := c.GC("prime", "mayor")
		if err != nil {
			t.Fatalf("pc prime mayor failed: %v\n%s", err, out)
		}
		trimmed := strings.TrimSpace(out)
		if trimmed == "" {
			t.Fatal("pc prime mayor produced empty output")
		}
		// A rendered template should NOT be the default fallback.
		if strings.Contains(out, "# Plasma City Agent") {
			t.Error("pc prime mayor returned the default prompt instead of the mayor template")
		}
	})

	t.Run("DifferentAgent_OutputsDifferentPrompt", func(t *testing.T) {
		mayorOut, err := c.GC("prime", "mayor")
		if err != nil {
			t.Fatalf("pc prime mayor: %v\n%s", err, mayorOut)
		}
		bootOut, err := c.GC("prime", "boot")
		if err != nil {
			t.Fatalf("pc prime boot: %v\n%s", err, bootOut)
		}
		if strings.TrimSpace(bootOut) == "" {
			t.Fatal("pc prime boot produced empty output")
		}
		if mayorOut == bootOut {
			t.Error("mayor and boot should have different prompts")
		}
	})

	t.Run("UnknownAgent_ReturnsDefaultPrompt", func(t *testing.T) {
		out, err := c.GC("prime", "nonexistent-agent-xyz")
		if err != nil {
			t.Fatalf("pc prime nonexistent-agent-xyz failed: %v\n%s", err, out)
		}
		if !strings.Contains(out, "# Plasma City Agent") {
			t.Errorf("expected default prompt for unknown agent, got:\n%s", out)
		}
	})

	t.Run("PC_AGENT_Fallback", func(t *testing.T) {
		testEnv.With("PC_AGENT", "mayor")
		defer testEnv.Without("PC_AGENT")

		out, err := c.GC("prime")
		if err != nil {
			t.Fatalf("pc prime (PC_AGENT=mayor) failed: %v\n%s", err, out)
		}
		if strings.TrimSpace(out) == "" {
			t.Fatal("pc prime with PC_AGENT=mayor produced empty output")
		}
		if strings.Contains(out, "# Plasma City Agent") {
			t.Error("pc prime with PC_AGENT=mayor returned default prompt instead of mayor template")
		}
	})

	t.Run("NoArgsNoEnv_ReturnsDefaultPrompt", func(t *testing.T) {
		// Ensure PC_AGENT is not set.
		testEnv.Without("PC_AGENT")

		out, err := c.GC("prime")
		if err != nil {
			t.Fatalf("pc prime (no args, no PC_AGENT) failed: %v\n%s", err, out)
		}
		if !strings.Contains(out, "# Plasma City Agent") {
			t.Errorf("expected default prompt when no agent specified, got:\n%s", out)
		}
	})

	t.Run("HookMode_DoesNotCrash", func(t *testing.T) {
		out, err := c.GC("prime", "--hook", "mayor")
		if err != nil {
			t.Fatalf("pc prime --hook mayor failed: %v\n%s", err, out)
		}
		if strings.TrimSpace(out) == "" {
			t.Fatal("pc prime --hook mayor produced empty output")
		}
	})
}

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
