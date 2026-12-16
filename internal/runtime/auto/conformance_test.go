package auto

import (
	"fmt"
	"sync/atomic"
	"testing"

	"github.com/honki12345/plasma-city/internal/runtime"
	"github.com/honki12345/plasma-city/internal/runtime/runtimetest"
)

func TestAutoConformance(t *testing.T) {
	var counter int64

	runtimetest.RunProviderTests(t, func(_ *testing.T) (runtime.Provider, runtime.Config, string) {
		return New(runtime.NewFake(), runtime.NewFake()), runtime.Config{}, fmt.Sprintf("auto-conform-%d", atomic.AddInt64(&counter, 1))
	})
}
