package main

import (
	"fmt"
	"io"

	"github.com/spf13/cobra"
)

func newImportMigrateCmd(stdout, stderr io.Writer) *cobra.Command {
	var dryRun bool
	cmd := &cobra.Command{
		Use:        "migrate",
		Short:      "Deprecated compatibility shim for legacy migration",
		Hidden:     true,
		Deprecated: `use "pc doctor" and "pc doctor --fix"`,
		Long: `Deprecated compatibility shim.

Use "pc doctor" to inspect legacy pack surfaces and
"pc doctor --fix" for the safe mechanical cases that currently have
automatic rewrites.`,
		Args: cobra.NoArgs,
		RunE: func(_ *cobra.Command, _ []string) error {
			if doImportMigrate(dryRun, stdout, stderr) != 0 {
				return errExit
			}
			return nil
		},
	}
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "deprecated no-op compatibility flag")
	return cmd
}

func doImportMigrate(dryRun bool, _ io.Writer, stderr io.Writer) int {
	_ = dryRun
	fmt.Fprintln(stderr, "pc import migrate has been deprecated.")                                                                              //nolint:errcheck // best-effort stderr
	fmt.Fprintln(stderr, `Use "pc doctor" to inspect legacy pack surfaces.`)                                                                    //nolint:errcheck // best-effort stderr
	fmt.Fprintln(stderr, `Use "pc doctor --fix" for the safe mechanical cases that currently have automatic rewrites, then rerun "pc doctor".`) //nolint:errcheck // best-effort stderr
	fmt.Fprintln(stderr, `This shim no longer performs in-place legacy-to-current pack rewrites.`)                                              //nolint:errcheck // best-effort stderr
	fmt.Fprintln(stderr, `See docs/guides/shareable-packs.md for current pack layout guidance; use pc doctor for migration checks.`)            //nolint:errcheck // best-effort stderr
	return 1
}
