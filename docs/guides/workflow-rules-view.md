---
title: "Workflow & Rules View"
description: How the dashboard draws a formula as a workflow and how a pack exports its rule list.
---

`GET /v0/city/{cityName}/workflow-rules` (optionally `?formula=<name>`) answers,
for each workflow formula installed in the city:

- the authored steps — order (`needs`), `condition`, check/retry loops with
  their `max_attempts`, `[steps.gate]` gates, and teardown steps;
- a rule table that the formula's pack exports (phase × verdict → action);
- where every live run of the formula is right now (current step, attempt,
  waiting on a human gate).

Nothing in it is specific to a pack. The flow comes from the formula TOML; the
rule table comes from a script the pack ships. The dashboard's built-in screens
(진행 / Runs and its detail) stay the upstream ones; a pack that wants to draw
its rules provides a [pack tab](#pack-tabs).

## Which formulas are shown

Every city-layer workflow formula that declares `[metadata] rules_describe`.
If none does, every workflow formula is shown (flow and cards only).

## Exporting a rule list from a pack

Declare the script in the formula:

```toml
[metadata]
rules_describe = "../assets/scripts/rules-describe.sh"
```

The path resolves like `description_file`: `../assets/...` through the formula
layers (a higher layer can shadow it), anything else relative to the formula
file. The supervisor runs the script with the city runtime environment
(`PC_CITY`, `PC_CITY_PATH`, ...), no stdin, a 10 second timeout and a 1 MiB
output cap, on every request. The script must print one JSON object to stdout
and exit 0. On failure the answer still carries the flow and reports the error
instead of the table (`rules_error`).

Because the script runs on each refresh, a rule change that the script reads
from disk shows up without restarting the city.

### Format `plasmacity.rules.v1`

```json
{
  "schema": "plasmacity.rules.v1",
  "title": "Routing rules",
  "source": "/path/to/the/rule/file",
  "updated_at": "2026-12-16T17:01:53+09:00",
  "phases": ["intake", "build", "verify"],
  "groups": [
    {"id": "auto", "label": "automatic", "tone": "auto"},
    {"id": "person", "label": "a person decides", "tone": "human"}
  ],
  "actions": [
    {"id": "next", "name": "Continue", "group": "auto", "go": "next",
     "go_label": "next step", "limit": null, "over": "", "human": false, "note": ""},
    {"id": "fix", "name": "Fix", "group": "auto", "go": "fix",
     "go_label": "back to build, then again", "limit": 3,
     "over": "a person decides", "human": false, "note": "..."}
  ],
  "rules": [
    {"phase": "verify", "verdict": "passed", "action": "next", "note": "...", "common": false},
    {"phase": "verify", "verdict": "tests failed", "action": "fix", "note": "...", "common": false}
  ],
  "gates": [
    {"phase": "ship", "verdict": "merged", "approve_text": "merge approved", "ask": "..."}
  ],
  "limits": [{"id": "card", "label": "follow-ups per card", "value": 10}],
  "pass": [{"phase": "verify", "change": "UI", "needs": ["screenshots", "tests"]}]
}
```

| Field | Required | Meaning |
|---|---|---|
| `schema` | yes | `plasmacity.rules.v1` |
| `rules[]` | yes | One row per (phase, verdict): the action taken. `common: true` marks verdicts that apply to every phase (hidden by default). |
| `phases[]` | no | Phase order for the tabs. Phases only seen in `rules` are appended. |
| `actions[]` | no | Action catalogue: `go` is the move (`next`, `again`, `fix`, `side`, `stop`, ...), `limit` the per-card budget (`null` = none), `over` what happens past it, `human` whether a person must confirm. |
| `groups[]` | no | Colour family of each action group: `tone` is `auto` (blue), `human` (orange), `condition` (purple) or `muted`. Any other value renders muted. |
| `gates[]` | no | Approval gates: the phrase a person uses (`approve_text`) and what is asked (`ask`). Matched to a formula gate through the step's `rules.phase` / `rules.done`. |
| `limits[]` | no | Card-wide budgets shown under the tables. |
| `pass[]` | no | Evidence required to pass a phase, by kind of change. |
| `title`, `source`, `updated_at` | no | Shown above the table. |

Unknown fields are ignored; malformed rows are dropped.

### Linking steps to rule rows

Give a step the metadata keys `rules.phase` and `rules.done` (the verdict that
completes it). The answer then links that step to the matching phase in the
rule table, and a gate on that step to the matching `gates[]` approval phrase. These keys are plain step metadata (not `pc.*`), so
they reach the step's bead and workers can read them too.

### Where a card is

A run's current position is every authored step whose bead is in progress;
when nothing is in progress, the open steps with no open blockers. A human
gate counts as the current position once the step it guards has no other open
blocker. The verdict column shows the step bead's `inbox.judgement`, `verdict`
or `review.verdict` metadata, whichever is set.

## Pack tabs

A pack can put a screen of its own into the dashboard header: one complete
HTML document that a pack script prints. The dashboard adds one tab per
declaration (dashed outline, label as declared) at `/pack-tab/<id>` and shows
the document there in a sandboxed iframe that fills the space under the
header and scrolls inside itself.

### Declaring a tab

In the formula's `[metadata]`:

```toml
[metadata]
dashboard_tab = "../assets/ui/ruleboard.sh"  # prints one HTML document
dashboard_tab_label = "업무 진행 규칙"          # header label (default: the id)
dashboard_tab_id = "routing-rules"           # URL id (default: the formula name)
```

Every city-layer formula that declares `dashboard_tab` contributes a tab; when
two declare the same id, the formula whose name sorts first wins. The path
resolves exactly like `rules_describe`: `../assets/...` through the formula
layers (a higher layer can shadow it), anything else relative to the formula
file.

### Placing a tab inside the progress screen

Two optional keys move the tab out of the header row and make it the main
view of the progress (`/runs`) screen, above the 「지금 진행」 list of runs in
flight (one line per run, named by the request card it carries):

```toml
[metadata]
dashboard_tab_place = "progress"                 # no header tab of its own
dashboard_tab_views = "table:판정 표,map:규칙 지도"  # id:label, ... — the first is shown
```

- `GET .../pack-tabs` returns them as `place` and `views` (`[{id, label}]`;
  a view without a label uses its id, a repeated id keeps the first). A pack
  that sets neither keeps its header tab as before.
- The screen has no view picker: it frames the same document, sandboxed the
  same way, at `.../document#<first view id>&embed`. The document reads
  `location.hash` to pick the view; `&embed` means it sits inside the
  progress screen, so it should hide its own picker. Old `/runs?view=<id>`
  links open the same one screen.
- A placed tab without views frames the document without a fragment. With
  more than one placed tab, the first one's first view is shown.

### Script contract

- Run by the supervisor with the city runtime environment (`PC_CITY`,
  `PC_CITY_PATH`, ...), working directory the script's own, no stdin.
- Print one complete HTML document to stdout and exit 0.
- 10 second timeout, 2 MiB output cap. Past either, or on a non-zero exit,
  the tab shows the reason (`error`, including the first part of stderr)
  instead of the document.
- The supervisor keeps the last good document per tab and does not re-run
  the script while nothing changed: it re-runs it after a bead is created,
  updated, closed or deleted (session beads excepted — their liveness churn
  is not work), and at least every 5 minutes, so a script that reads its
  rules from disk shows edits without restarting the city. After a change
  the kept document is still served at once and the new one is built in the
  background for the next read (background builds of one tab at most every
  10 seconds); a kept document older than 2 minutes is not served after a
  change — that read waits for the script. Listing the tabs
  (`GET .../pack-tabs`, every dashboard load) builds missing or out-of-date
  documents ahead of time. A failed run is not kept: the next read runs the
  script again.
- The dashboard frames `GET .../pack-tabs/{id}/document` in
  `<iframe sandbox="allow-scripts">` (no `allow-same-origin`), and that
  response carries its own policy: `Content-Security-Policy: sandbox
  allow-scripts; default-src 'none'; script-src 'unsafe-inline';
  style-src 'unsafe-inline'; img-src data:; font-src data:`. Inline scripts
  and styles work; the document has an opaque origin and cannot fetch
  anything, so it has no access to dashboard cookies, storage or API. Put
  everything the screen needs into the document itself.

### API

- `GET /v0/city/{cityName}/pack-tabs` →
  `{"tabs":[{"id","label","formula","script"}]}` — every declared tab;
  `script` is the resolved path (empty when the declared path does not
  resolve). Always a list, empty when no formula declares a tab.
- `GET /v0/city/{cityName}/pack-tabs/{id}` → `{"id","label","html","error"}`
  — the document (kept or freshly run, see above). A script failure is still `200` with `error` set and
  `html` empty; an unknown id is `404`.
- `GET /v0/city/{cityName}/pack-tabs/{id}/document` → the document itself
  (`text/html`, with the sandbox policy above). On a script failure, a short
  HTML page with the reason. This is what the dashboard tab frames: a
  `srcdoc` frame would inherit the dashboard's strict policy and block the
  pack's inline scripts.
