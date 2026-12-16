//go:build acceptance_b

package tierb_test

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/fsys"
	helpers "github.com/honki12345/plasma-city/test/acceptance/helpers"
)

func TestPlainIdleOpenBeadCountsStayBounded(t *testing.T) {
	probe := idleBeadStabilityProbeConfig(t)
	env := newIsolatedTierBEnv(t, "fake")
	c := helpers.NewCity(t, env)
	c.Init("claude")
	setCityPatrolInterval(t, c.Dir, "1s")
	writePlainIdleProbeOrders(t, c.Dir)

	c.StartWithSupervisor()

	beforeActivity := waitForClosedOrderRuns(t, c.Dir, "idle-exec", 1, 30*time.Second)
	time.Sleep(probe.Warmup)
	beforeSamples := closedOrderRunCount(t, c.Dir, "idle-exec")
	samples := sampleOpenBeadCounts(t, c.Dir, probe)
	afterSamples := closedOrderRunCount(t, c.Dir, "idle-exec")
	if afterSamples <= beforeSamples {
		t.Fatalf("plain idle exec order did not advance during sampling: before_activity=%d before_samples=%d after_samples=%d\n%s",
			beforeActivity,
			beforeSamples,
			afterSamples,
			formatBeadCountSnapshots(samples),
		)
	}
	assertOpenBeadCountsStayBounded(t, samples)
}

func sampleOpenBeadCounts(t *testing.T, cityDir string, probe idleBeadStabilityProbe) []beadCountSnapshot {
	t.Helper()
	samples := make([]beadCountSnapshot, 0, probe.Samples)
	for i := 0; i < probe.Samples; i++ {
		samples = append(samples, readOpenBeadSnapshot(t, cityDir))
		time.Sleep(probe.Interval)
	}
	return samples
}

func assertOpenBeadCountsStayBounded(t *testing.T, samples []beadCountSnapshot) {
	t.Helper()
	baselineWindow := len(samples) / 3
	if baselineWindow < 1 {
		baselineWindow = 1
	}
	baselineIssues, baselineWisps := samples[0].OpenIssues, samples[0].OpenWisps
	for _, sample := range samples[1:baselineWindow] {
		if sample.OpenIssues > baselineIssues {
			baselineIssues = sample.OpenIssues
		}
		if sample.OpenWisps > baselineWisps {
			baselineWisps = sample.OpenWisps
		}
	}
	maxIssues, maxWisps := baselineIssues, baselineWisps
	for _, sample := range samples[baselineWindow:] {
		if sample.OpenIssues > maxIssues {
			maxIssues = sample.OpenIssues
		}
		if sample.OpenWisps > maxWisps {
			maxWisps = sample.OpenWisps
		}
	}

	const toleratedOpenJitter = 3
	if maxIssues > baselineIssues+toleratedOpenJitter {
		t.Fatalf("open issue count grew during idle cycles:\n%s", formatBeadCountSnapshots(samples))
	}
	if maxWisps > baselineWisps+toleratedOpenJitter {
		t.Fatalf("open wisp count grew during idle cycles:\n%s", formatBeadCountSnapshots(samples))
	}
}

func TestIdleBeadStabilityProbeConfigReadsNightlyOverrides(t *testing.T) {
	t.Setenv("PC_IDLE_BEAD_STABILITY_WARMUP", "10s")
	t.Setenv("PC_IDLE_BEAD_STABILITY_SAMPLES", "36")
	t.Setenv("PC_IDLE_BEAD_STABILITY_INTERVAL", "5s")

	got := idleBeadStabilityProbeConfig(t)
	if got.Warmup != 10*time.Second {
		t.Fatalf("Warmup = %s, want 10s", got.Warmup)
	}
	if got.Samples != 36 {
		t.Fatalf("Samples = %d, want 36", got.Samples)
	}
	if got.Interval != 5*time.Second {
		t.Fatalf("Interval = %s, want 5s", got.Interval)
	}
}

type idleBeadStabilityProbe struct {
	Warmup   time.Duration
	Samples  int
	Interval time.Duration
}

func idleBeadStabilityProbeConfig(t *testing.T) idleBeadStabilityProbe {
	t.Helper()
	return idleBeadStabilityProbe{
		Warmup:   idleProbeDurationEnv(t, "PC_IDLE_BEAD_STABILITY_WARMUP", 3*time.Second),
		Samples:  idleProbeSamplesEnv(t, "PC_IDLE_BEAD_STABILITY_SAMPLES", 8),
		Interval: idleProbeDurationEnv(t, "PC_IDLE_BEAD_STABILITY_INTERVAL", 2*time.Second),
	}
}

func idleProbeDurationEnv(t *testing.T, key string, fallback time.Duration) time.Duration {
	t.Helper()
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		t.Fatalf("%s must be a positive Go duration, got %q", key, raw)
	}
	return d
}

func idleProbeSamplesEnv(t *testing.T, key string, fallback int) int {
	t.Helper()
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 2 {
		t.Fatalf("%s must be an integer >= 2, got %q", key, raw)
	}
	return n
}

func newIsolatedTierBEnv(t *testing.T, sessionProvider string) *helpers.Env {
	t.Helper()
	gcBin, err := helpers.ResolveGCPath(testEnvB)
	if err != nil {
		t.Fatalf("resolve pc binary: %v", err)
	}

	root := helpers.TempDir(t)
	gcHome := filepath.Join(root, "pc-home")
	runtimeDir := filepath.Join(root, "runtime")
	for _, dir := range []string{gcHome, runtimeDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("create %s: %v", dir, err)
		}
	}
	if err := helpers.WriteSupervisorConfig(gcHome); err != nil {
		t.Fatalf("write supervisor config: %v", err)
	}

	return helpers.NewEnv(gcBin, gcHome, runtimeDir).
		With("PC_BEADS", "file").
		With("PC_DOLT", "skip").
		With("PC_SESSION", sessionProvider)
}

func rewriteGastownPatrolInterval(t *testing.T, cityDir, interval string) {
	t.Helper()
	path := filepath.Join(cityDir, "city.toml")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read city.toml: %v", err)
	}
	body := string(data)
	if !strings.Contains(body, `patrol_interval = "30s"`) {
		t.Fatalf("city.toml missing expected gastown patrol interval")
	}
	body = strings.Replace(body, `patrol_interval = "30s"`, fmt.Sprintf("patrol_interval = %q", interval), 1)
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}
}

func setCityPatrolInterval(t *testing.T, cityDir, interval string) {
	t.Helper()
	path := filepath.Join(cityDir, "city.toml")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read city.toml: %v", err)
	}
	lines := strings.Split(string(data), "\n")
	for i, line := range lines {
		if strings.HasPrefix(strings.TrimSpace(line), "patrol_interval =") {
			lines[i] = fmt.Sprintf("patrol_interval = %q", interval)
			if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0o644); err != nil {
				t.Fatalf("write city.toml: %v", err)
			}
			return
		}
	}
	for i, line := range lines {
		if strings.TrimSpace(line) == "[daemon]" {
			lines = append(lines[:i+1], append([]string{fmt.Sprintf("patrol_interval = %q", interval)}, lines[i+1:]...)...)
			if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0o644); err != nil {
				t.Fatalf("write city.toml: %v", err)
			}
			return
		}
	}
	body := strings.TrimRight(string(data), "\n") + fmt.Sprintf("\n\n[daemon]\npatrol_interval = %q\n", interval)
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatalf("write city.toml: %v", err)
	}
}

func writePlainIdleProbeOrders(t *testing.T, cityDir string) {
	t.Helper()
	orderDir := filepath.Join(cityDir, "orders")
	if err := os.MkdirAll(orderDir, 0o755); err != nil {
		t.Fatalf("create orders dir: %v", err)
	}
	body := `[order]
description = "Nightly plain idle-city exec tracking leak probe"
exec = "true"
trigger = "cooldown"
interval = "1s"
`
	if err := os.WriteFile(filepath.Join(orderDir, "idle-exec.toml"), []byte(body), 0o644); err != nil {
		t.Fatalf("write plain idle order: %v", err)
	}
}

type beadCountSnapshot struct {
	At         time.Time
	OpenIssues int
	OpenWisps  int
	IssueIDs   []string
	WispIDs    []string
}

func readOpenBeadSnapshot(t *testing.T, cityDir string) beadCountSnapshot {
	t.Helper()
	store, err := beads.OpenFileStore(fsys.OSFS{}, filepath.Join(cityDir, ".pc", "beads.json"))
	if err != nil {
		t.Fatalf("open file bead store: %v", err)
	}

	issues, err := store.List(beads.ListQuery{Status: "open", AllowScan: true, TierMode: beads.TierIssues})
	if err != nil {
		t.Fatalf("list open issue beads: %v", err)
	}
	wisps, err := store.List(beads.ListQuery{Status: "open", AllowScan: true, TierMode: beads.TierWisps})
	if err != nil {
		t.Fatalf("list open wisp beads: %v", err)
	}

	return beadCountSnapshot{
		At:         time.Now(),
		OpenIssues: len(issues),
		OpenWisps:  len(wisps),
		IssueIDs:   describeOpenBeads(issues),
		WispIDs:    describeOpenBeads(wisps),
	}
}

func waitForClosedOrderRuns(t *testing.T, cityDir, orderName string, want int, timeout time.Duration) int {
	t.Helper()
	var got int
	deadline := time.Now().Add(timeout)
	for {
		got = closedOrderRunCount(t, cityDir, orderName)
		if got >= want {
			return got
		}
		if time.Now().After(deadline) {
			t.Fatalf("order %q closed tracking beads = %d, want at least %d within %s", orderName, got, want, timeout)
		}
		time.Sleep(250 * time.Millisecond)
	}
}

func closedOrderRunCount(t *testing.T, cityDir, orderName string) int {
	t.Helper()
	store, err := beads.OpenFileStore(fsys.OSFS{}, filepath.Join(cityDir, ".pc", "beads.json"))
	if err != nil {
		t.Fatalf("open file bead store: %v", err)
	}
	runs, err := store.List(beads.ListQuery{
		Status:        "closed",
		Label:         "order-run:" + orderName,
		IncludeClosed: true,
		AllowScan:     true,
		TierMode:      beads.TierBoth,
	})
	if err != nil {
		t.Fatalf("list closed order runs for %q: %v", orderName, err)
	}
	n := 0
	for _, run := range runs {
		if slices.Contains(run.Labels, "order-tracking") {
			n++
		}
	}
	return n
}

func describeOpenBeads(rows []beads.Bead) []string {
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		kind := row.Metadata["pc.kind"]
		if kind == "" {
			kind = row.Type
		}
		out = append(out, fmt.Sprintf("%s:%s:%s", row.ID, row.Status, kind))
	}
	sort.Strings(out)
	if len(out) > 12 {
		out = append(out[:12], fmt.Sprintf("...(+%d)", len(out)-12))
	}
	return out
}

func formatBeadCountSnapshots(samples []beadCountSnapshot) string {
	var b strings.Builder
	for i, sample := range samples {
		fmt.Fprintf(&b, "%02d at=%s open_issues=%d open_wisps=%d issue_ids=%v wisp_ids=%v\n",
			i,
			sample.At.Format(time.RFC3339),
			sample.OpenIssues,
			sample.OpenWisps,
			sample.IssueIDs,
			sample.WispIDs,
		)
	}
	return b.String()
}

func (s beadCountSnapshot) String() string {
	return fmt.Sprintf("open_issues=%d open_wisps=%d issue_ids=%v wisp_ids=%v",
		s.OpenIssues, s.OpenWisps, s.IssueIDs, s.WispIDs)
}

// openOrderWispCount counts open formula wisps an order created, in either
// storage tier: under the default bd-1.0.4 compatibility the wisp policy is
// history-backed, so the root lands in the issues tier.
func openOrderWispCount(t *testing.T, cityDir, orderName string) int {
	t.Helper()
	store, err := beads.OpenFileStore(fsys.OSFS{}, filepath.Join(cityDir, ".pc", "beads.json"))
	if err != nil {
		t.Fatalf("open file bead store: %v", err)
	}
	rows, err := store.List(beads.ListQuery{Status: "open", Label: "order-run:" + orderName, AllowScan: true, TierMode: beads.TierBoth})
	if err != nil {
		t.Fatalf("list open order wisps for %q: %v", orderName, err)
	}
	n := 0
	for _, row := range rows {
		if row.Metadata["pc.kind"] == "wisp" {
			n++
		}
	}
	return n
}
