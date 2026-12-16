package main

import (
	"bytes"
	"io/fs"
	"strings"
	"testing"

	"github.com/honki12345/plasma-city/internal/brandcheck"
	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
)

// TestCLIHelpHasNoUpstreamName walks every command's help text and flag
// usage and fails on a leftover Gas City / Gas Town spelling. The allow list
// lives in internal/brandcheck.
func TestCLIHelpHasNoUpstreamName(t *testing.T) {
	// Building the root command discovers pack commands from the cwd city
	// and the supervisor registry; keep both away from the host.
	configureIsolatedRuntimeEnv(t)
	t.Chdir(t.TempDir())
	var buf bytes.Buffer
	root := newRootCmd(&buf, &buf)

	var walk func(c *cobra.Command)
	walk = func(c *cobra.Command) {
		texts := []string{c.Short, c.Long, c.Example, c.Deprecated}
		c.LocalFlags().VisitAll(func(f *pflag.Flag) { texts = append(texts, f.Usage) })
		for _, text := range texts {
			for _, hit := range brandcheck.Find(text) {
				t.Errorf("%s: help text has upstream name %q: …%s…", c.CommandPath(), hit.Match, hit.Context)
			}
		}
		for _, sub := range c.Commands() {
			walk(sub)
		}
	}
	walk(root)
}

// TestInitPromptsHaveNoUpstreamName checks the prompts `pc init` writes into
// a new city.
func TestInitPromptsHaveNoUpstreamName(t *testing.T) {
	err := fs.WalkDir(defaultPrompts, ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := fs.ReadFile(defaultPrompts, path)
		if err != nil {
			return err
		}
		for _, hit := range brandcheck.Find(string(data)) {
			t.Errorf("%s: upstream name %q: …%s…", path, hit.Match, hit.Context)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, hit := range brandcheck.Find(string(metaAgentAuthorPrompt)) {
		t.Errorf("meta-agent-author prompt: upstream name %q: …%s…", hit.Match, strings.TrimSpace(hit.Context))
	}
}
