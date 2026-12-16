//go:build acceptance_c

package workerinference_test

import (
	"errors"
	"os"
	"path/filepath"

	runtimerex "github.com/honki12345/plasma-city/internal/runtime/rex"
	helpers "github.com/honki12345/plasma-city/test/acceptance/helpers"
)

// errNoRexCityState means the city has not recorded a Rex session yet (no
// agent started, or the city is not on Rex): there is nothing to look at.
var errNoRexCityState = errors.New("no Rex session recorded for this city")

// liveHandleRexStateDir is where the in-process live handle harness keeps
// its Rex provider state (it drives the provider directly, not through pc).
func liveHandleRexStateDir(root string) string {
	return filepath.Join(root, ".pc", "runtime", "rex")
}

// rexProviderForCity returns a Rex provider reading the state the city's
// agents were launched with: the in-process harness dir, else the dir pc
// itself uses for the city under the live env. It reads only recorded
// session/block IDs — the provider never resolves anything by label.
func rexProviderForCity(cityDir string) (*runtimerex.Provider, bool) {
	candidates := []string{liveHandleRexStateDir(cityDir)}
	if liveEnv != nil {
		candidates = append(candidates, helpers.RexCityStateDirs(liveEnv, cityDir)...)
	}
	for _, dir := range candidates {
		if _, err := os.Stat(filepath.Join(dir, "rex-session.json")); err != nil {
			continue
		}
		return runtimerex.New(runtimerex.Config{
			CityName:    filepath.Base(cityDir),
			StateDir:    dir,
			CityRoot:    cityDir,
			LabelPrefix: helpers.RexTestLabelPrefix,
		}), true
	}
	return nil, false
}
