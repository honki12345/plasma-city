package rex

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/honki12345/plasma-city/internal/runtime"
	"github.com/honki12345/plasma-city/internal/runtime/runtimetest"
)

// sharedFakeRex is one in-memory Rex server per test binary, the way one Rex
// server serves every city on a Mac. Each conformance case gets its own
// provider (its own city state dir), so cases only ever see their own
// sessions — the same isolation a real city has.
var (
	sharedFakeRexOnce sync.Once
	sharedFakeRexSrv  *fakeRex
)

func conformanceRex() *fakeRex {
	sharedFakeRexOnce.Do(func() { sharedFakeRexSrv = newFakeRex() })
	return sharedFakeRexSrv
}

func conformanceConfig(t *testing.T) Config {
	return Config{CityName: t.Name(), StateDir: t.TempDir(), caller: conformanceRex()}
}

// TestRexConformance runs the full runtime.Provider conformance suite against
// the Rex provider over the in-memory fake Rex server.
func TestRexConformance(t *testing.T) {
	var counter int64
	runtimetest.RunProviderTests(t, func(t *testing.T) (runtime.Provider, runtime.Config, string) {
		return New(conformanceConfig(t)), runtime.Config{WorkDir: t.TempDir()}, fmt.Sprintf("rex-conf-%d", atomic.AddInt64(&counter, 1))
	})
}
