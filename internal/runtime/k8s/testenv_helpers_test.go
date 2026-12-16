package k8s

import (
	"testing"
)

// clearDoltAndCityEnv empties the PC_DOLT_* / PC_K8S_DOLT_* / PC_CITY_PATH /
// PC_BIN / PC_STORE_ROOT env vars for the duration of the test so the child
// scripts spawned via runControllerScriptDeploy and runBeadsScript (which
// inherit the test process's env through `os.Environ()`) do not observe leaks
// from the developer's shell or an enclosing pc city. Each test's opts.Env
// continues to declare its own desired state, which overrides the emptied
// values when cmd.Env is flattened.
//
// PC_BIN is included because the test constructs its own cmd.Env with a fake
// PC_BIN entry appended after os.Environ(); on Linux, getenv() returns the
// first occurrence, so an inherited real PC_BIN would shadow the test's fake
// binary if not cleared here first.
//
// PC_STORE_ROOT in particular leaks whenever the suite runs inside a pc city
// (CI, agent worktrees), where it points at the enclosing city root. Tests
// that exercise the "store root unset" fall-back must neutralize it here, since
// they deliberately leave PC_STORE_ROOT out of their own opts.Env and so have
// nothing to override the leaked value.
//
// Shell scripts read these vars via `${VAR:-…}` / `[ -n "$VAR" ]` patterns, so
// an empty string is treated the same as unset — good enough to make the tests
// deterministic without needing a raw os.Unsetenv + manual cleanup.
func clearDoltAndCityEnv(t *testing.T) {
	t.Helper()
	for _, name := range []string{
		"PC_DOLT_HOST",
		"PC_DOLT_PORT",
		"PC_K8S_DOLT_HOST",
		"PC_K8S_DOLT_PORT",
		"PC_CITY_PATH",
		"PC_BIN",
		"PC_STORE_ROOT",
	} {
		t.Setenv(name, "")
	}
}
