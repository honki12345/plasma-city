package beadmeta

import (
	"strings"
	"testing"
)

// TestKnownMetadataKeysWellFormed asserts the declared vocabulary is internally
// consistent: every key is namespaced, non-empty, and unique. Identifier
// uniqueness is already guaranteed by the compiler (duplicate const names do not
// build); this covers the value side the compiler cannot see.
func TestKnownMetadataKeysWellFormed(t *testing.T) {
	if len(KnownMetadataKeys) == 0 {
		t.Fatal("KnownMetadataKeys is empty")
	}
	seen := make(map[string]struct{}, len(KnownMetadataKeys))
	for _, k := range KnownMetadataKeys {
		if k == "" {
			t.Error("KnownMetadataKeys contains an empty string")
			continue
		}
		if !strings.HasPrefix(k, Namespace) {
			t.Errorf("key %q does not start with namespace %q", k, Namespace)
		}
		if _, dup := seen[k]; dup {
			t.Errorf("key %q is declared more than once", k)
		}
		seen[k] = struct{}{}
	}
}

// TestKnownMetadataPrefixesWellFormed asserts every declared open-world prefix is
// namespaced and is a strict prefix (not a whole declared key).
func TestKnownMetadataPrefixesWellFormed(t *testing.T) {
	keys := make(map[string]struct{}, len(KnownMetadataKeys))
	for _, k := range KnownMetadataKeys {
		keys[k] = struct{}{}
	}
	for _, p := range KnownMetadataPrefixes {
		if !strings.HasPrefix(p, Namespace) {
			t.Errorf("prefix %q does not start with namespace %q", p, Namespace)
		}
		if _, isKey := keys[p]; isKey {
			t.Errorf("prefix %q is also declared as a whole key", p)
		}
	}
}

// TestPinnedValues guards the highest-churn keys against accidental value edits.
// These exact strings are part of the cross-module contract; renaming a value
// here without migrating call sites would silently break reads/writes, so they
// are pinned independently of the generator.
func TestPinnedValues(t *testing.T) {
	pinned := map[string]string{
		KindMetadataKey:              "pc.kind",
		RootBeadIDMetadataKey:        "pc.root_bead_id",
		StepRefMetadataKey:           "pc.step_ref",
		OutcomeMetadataKey:           "pc.outcome",
		RoutedToMetadataKey:          "pc.routed_to",
		ScopeRefMetadataKey:          "pc.scope_ref",
		AttemptMetadataKey:           "pc.attempt",
		ExecutionRoutedToMetadataKey: "pc.execution_routed_to",
		InstantiatingMetadataKey:     "pc.instantiating",
		FormulaVarPrefix:             "pc.var.",
		Namespace:                    "pc.",
		OptionMetadataPrefix:         "opt_",
		MoleculeFailedMetadataKey:    "molecule_failed",
		// The session-bead claim back-channel: `pc hook --claim` writes it and
		// `pc hook current` reads it back, so a value drift here would silently
		// break the only route a pool step has to its own bead id.
		CurrentClaimBeadIDMetadataKey: "current_claim_bead_id",
	}
	for got, want := range pinned {
		if got != want {
			t.Errorf("pinned value drift: got %q, want %q", got, want)
		}
	}
}
