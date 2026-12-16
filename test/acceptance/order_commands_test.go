//go:build acceptance_a

// Order command acceptance tests.
//
// These exercise pc order list, show, and check as a black box. Orders
// are formulas with gate conditions for periodic dispatch. The gastown
// example city ships several orders from its packs. Tests also cover
// the bare command error path and nonexistent order lookup.
package acceptance_test

import (
	"strings"
	"testing"

	helpers "github.com/honki12345/plasma-city/test/acceptance/helpers"
)

func TestOrderTutorialCity(t *testing.T) {
	c := helpers.NewCity(t, testEnv)
	c.InitNoStart("claude")

	t.Run("List_Succeeds", func(t *testing.T) {
		out, err := c.GC("order", "list")
		if err != nil {
			t.Fatalf("pc order list failed: %v\n%s", err, out)
		}
		// Tutorial city may or may not have orders. Should not crash.
		_ = out
	})

	t.Run("Show_Nonexistent_ReturnsError", func(t *testing.T) {
		out, err := c.GC("order", "show", "nonexistent-order-xyz")
		if err == nil {
			t.Fatal("expected error for nonexistent order, got success")
		}
		_ = out
	})

	t.Run("Check_Succeeds", func(t *testing.T) {
		// order check evaluates gates. Exit 0 = orders due, exit 1 = none due.
		// Either is acceptable; we're testing it doesn't crash.
		out, _ := c.GC("order", "check")
		_ = out
	})

	t.Run("NoSubcommand_ReturnsError", func(t *testing.T) {
		out, err := c.GC("order")
		if err == nil {
			t.Fatal("expected error for bare 'pc order', got success")
		}
		if !strings.Contains(out, "missing subcommand") {
			t.Errorf("expected 'missing subcommand' message, got:\n%s", out)
		}
	})

	t.Run("UnknownSubcommand_ReturnsError", func(t *testing.T) {
		out, err := c.GC("order", "explode")
		if err == nil {
			t.Fatal("expected error for unknown subcommand, got success")
		}
		if !strings.Contains(out, "unknown subcommand") {
			t.Errorf("expected 'unknown subcommand' message, got:\n%s", out)
		}
	})
}
