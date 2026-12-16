//go:build acceptance_a

// Shared git / worktree-setup.sh helpers for the worktree acceptance tests.
package acceptance_test

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=test", "GIT_AUTHOR_EMAIL=test@test",
		"GIT_COMMITTER_NAME=test", "GIT_COMMITTER_EMAIL=test@test")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return strings.TrimSpace(string(out))
}

// runScriptCommand runs a worktree-setup.sh script and returns its
// combined output without asserting on the result.
func runScriptCommand(script, repoDir, wt, agent string) ([]byte, error) {
	cmd := exec.Command("sh", script, repoDir, wt, agent, "--sync")
	cmd.Env = os.Environ()
	return cmd.CombinedOutput()
}
