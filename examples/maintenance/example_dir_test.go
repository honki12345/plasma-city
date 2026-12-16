package maintenance_test

import (
	"path/filepath"
	"runtime"

	"github.com/honki12345/plasma-city/internal/bazeltest"
)

// exampleDir returns this package's directory. The maintenance-script tests
// here exercise the bundled core and dolt pack scripts, addressed relative to
// it (../../internal/bootstrap/packs/core, ../bd/dolt).
func exampleDir() string {
	if root := bazeltest.OverrideRoot(); root != "" {
		return filepath.Join(root, "examples", "maintenance")
	}
	_, filename, _, _ := runtime.Caller(0)
	return filepath.Dir(filename)
}
