package main

import (
	"fmt"
	"os"
	"os/exec"
	"sort"
	"strings"

	"github.com/honki12345/plasma-city/internal/config"
	"github.com/honki12345/plasma-city/internal/doctor"
)

// packRuntimesDoctorCheck reports pack-declared runtimes ([runtimes.<name>]
// in pack.toml). They were served by the exec proxy, which drove an in-box
// tmux session and was removed with tmux, so any declaration is an error
// pointing at Rex. The install probe still runs so the report names a
// missing executable too.
type packRuntimesDoctorCheck struct {
	cfg *config.City
}

func newPackRuntimesDoctorCheck(cfg *config.City) *packRuntimesDoctorCheck {
	return &packRuntimesDoctorCheck{cfg: cfg}
}

// Name implements doctor.Check.
func (*packRuntimesDoctorCheck) Name() string { return "pack-runtimes" }

// CanFix implements doctor.Check. Installation belongs to the pack's own
// install/doctor flow, so this check is diagnostic-only.
func (*packRuntimesDoctorCheck) CanFix() bool { return false }

// WarmupEligible implements doctor.Check. Handshakes fork the runtime
// executable, so the check stays out of `pc start` warm-up.
func (*packRuntimesDoctorCheck) WarmupEligible() bool { return false }

// Fix implements doctor.Check.
func (*packRuntimesDoctorCheck) Fix(_ *doctor.CheckContext) error { return nil }

// Run implements doctor.Check.
func (c *packRuntimesDoctorCheck) Run(_ *doctor.CheckContext) *doctor.CheckResult {
	if c.cfg == nil || len(c.cfg.Runtimes) == 0 {
		return okCheck("pack-runtimes", "no pack-declared runtimes")
	}
	names := make([]string, 0, len(c.cfg.Runtimes))
	for name := range c.cfg.Runtimes {
		names = append(names, name)
	}
	sort.Strings(names)

	var failures []string
	for _, name := range names {
		rt := c.cfg.Runtimes[name]
		if detail := packRuntimeInstallFailure(rt); detail != "" {
			failures = append(failures, detail)
			continue
		}
		failures = append(failures, fmt.Sprintf("runtime %q (pack %q): pack-declared runtimes are not supported (the exec proxy was removed with tmux)", rt.Name, rt.PackName))
	}
	if len(failures) > 0 {
		return errorCheck("pack-runtimes",
			fmt.Sprintf("%d of %d pack runtime(s) unusable", len(failures), len(names)),
			"remove the [runtimes.<name>] declaration and use [session] provider = \"rex\"",
			failures)
	}
	return okCheck("pack-runtimes", fmt.Sprintf("%d pack runtime(s) installed and handshaking", len(names)))
}

// packRuntimeInstallFailure reports why a declared runtime executable is
// not invocable, or "" when it is. Commands containing a path separator
// were resolved at composition; bare names resolve on PATH like the exec
// provider does at session start.
func packRuntimeInstallFailure(rt config.DiscoveredRuntime) string {
	if !strings.Contains(rt.Command, "/") {
		if _, err := exec.LookPath(rt.Command); err != nil {
			return fmt.Sprintf("runtime %q (pack %q): %q not found on PATH", rt.Name, rt.PackName, rt.Command)
		}
		return ""
	}
	info, err := os.Stat(rt.Command)
	if err != nil {
		return fmt.Sprintf("runtime %q (pack %q): executable not found at %s", rt.Name, rt.PackName, rt.Command)
	}
	if info.IsDir() || info.Mode().Perm()&0o111 == 0 {
		return fmt.Sprintf("runtime %q (pack %q): %s is not an executable file", rt.Name, rt.PackName, rt.Command)
	}
	return ""
}
