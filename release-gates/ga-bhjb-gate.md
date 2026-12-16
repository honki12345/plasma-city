# Release gate: ga-bhjb - TestMain rig env scrub (ga-d02c)

Feature bead: **ga-d02c** (closed) - Fix: scrub pc rig env vars in cmd/pc TestMain to stop dolt sql-server orphans
Review bead: **ga-bhjb** (needs-deploy)
PR: <https://github.com/honki12345/plasma-city/pull/1199>
Branch: `release/ga-bhjb`, rebased onto `origin/main` at `0c60ee793`

## Rebase disposition

PR #1199 originally added a cmd/pc `TestMain` scrub helper. Current `main`
already contains the generalized test-environment scrub helpers, so the rebase
keeps the canonical `cmd/pc/testenv_test.go` implementation and adapts the PR
coverage to that shape:

- `cmd/pc/testenv_test.go` now covers `clearProcessLiveEnvForTests` scrubbing
  inherited GC/BEADS/DOLT state while preserving test-control variables.
- `cmd/pc/testenv_test.go` keeps coverage for `isTestscriptCommandInvocation`
  so testscript command reinvocations are not scrubbed.
- `cmd/pc/path_helpers_test.go` routes `clearInheritedBeadsEnv` through
  `liveEnvKeysForTests()` and preserves `PC_HOME`, which cmd/pc package tests
  require during supervisor registry setup.

The duplicate pre-rebase helper file (`cmd/pc/testmain_test.go`) is no longer
needed after the rebase because the canonical helper already lives in
`cmd/pc/testenv_test.go`.

## Verification

| Check | Result |
|-------|--------|
| Rebase onto current `origin/main` | PASS |
| Focused pre-rebase PR tests | PASS |
| Focused post-conflict regression tests | PASS |
| Pre-commit hook | PASS |
| Branch working tree | Clean |

Focused tests run after resolving conflicts:

```text
go test ./cmd/pc -run 'TestCityRuntimeRunStartupPreflightsManagedDoltBeforeSessionSnapshot|Test(ClearProcessLiveEnvForTestsUnsetsInheritedState|IsTestscriptCommandInvocation)' -count=1
```

The first post-rebase `go test ./cmd/pc -count=1` exposed a conflict-resolution
bug where `clearInheritedBeadsEnv` scrubbed `PC_HOME` too broadly. The final
branch fixes that by preserving `PC_HOME`, then the focused regression above
passed.

The local pre-commit hook also passed with:

- `lint-changed: ./cmd/pc`
- OpenAPI/schema sync checks
- `go vet ./...`
- observable fast unit sweep: `PC_FAST_UNIT=1 scripts/go-test-observable test -- -p=4 -count=1 ./...`
- docs sync tests
- dashboard generation, build, typecheck, and `go test ./cmd/pc/dashboard/...`

## Disposition

Release gate remains PASS after rebase. The PR branch is ready to push back to
`quad341:release/ga-bhjb`.
