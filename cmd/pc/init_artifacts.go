package main

import (
	"fmt"
	"io"

	"github.com/honki12345/plasma-city/internal/fsys"
)

func ensureInitArtifacts(cityPath string, stderr io.Writer, commandName string) {
	if commandName == "" {
		commandName = "pc start"
	}
	if code := installClaudeHooks(fsys.OSFS{}, cityPath, stderr); code != 0 {
		fmt.Fprintf(stderr, "%s: installing claude hooks: exit %d\n", commandName, code) //nolint:errcheck // best-effort stderr
	}
}
