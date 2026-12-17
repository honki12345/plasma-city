package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/honki12345/plasma-city/internal/api/apierr"
	"github.com/honki12345/plasma-city/internal/beadmeta"
	"github.com/honki12345/plasma-city/internal/beads"
	"github.com/honki12345/plasma-city/internal/citylayout"
	"github.com/honki12345/plasma-city/internal/formula"
)

// Workflow & rules view: one read that tells the dashboard what an installed
// formula looks like as a workflow (steps, order, conditions, retry budgets,
// human gates), what rule list the pack that ships it exports, and where each
// live card currently sits. Nothing here is specific to any pack — the step
// shape comes from the formula TOML and the rules from the pack's own
// describe script (formula `[metadata] rules_describe`), whose JSON contract
// is documented in docs/guides/workflow-rules-view.md.

// rulesDescribeMetadataKey is the formula-level [metadata] key naming the
// pack script that prints the rule list. Relative paths resolve like
// description_file: "../assets/..." through the formula layers, anything
// else against the formula file's directory.
const rulesDescribeMetadataKey = "rules_describe"

// rulesDescribeTimeout bounds the describe script; the view degrades to the
// workflow alone if the script is slow or fails.
const rulesDescribeTimeout = 10 * time.Second

// rulesDescribeMaxBytes caps the rule list the API will relay.
const rulesDescribeMaxBytes = 1 << 20

// WorkflowRulesInput is the Huma input for GET /v0/city/{cityName}/workflow-rules.
type WorkflowRulesInput struct {
	CityScope
	Formula string `query:"formula" required:"false" doc:"Formula to describe. Default: every city formula that declares [metadata] rules_describe; when none does, every workflow formula."`
}

// WorkflowRuleStep is one authored step of a formula, in authored order.
type WorkflowRuleStep struct {
	ID          string            `json:"id" doc:"Authored step id."`
	Title       string            `json:"title"`
	Parent      string            `json:"parent,omitempty" doc:"Enclosing step id for children of a loop/check step."`
	Needs       []string          `json:"needs,omitempty" doc:"Authored step ids this step waits for."`
	Condition   string            `json:"condition,omitempty" doc:"Compile-time condition; the step exists only when it holds."`
	Kind        string            `json:"kind" doc:"task, check (inline run/check loop), retry, gate-guarded, scope, cleanup, drain."`
	MaxAttempts int               `json:"max_attempts,omitempty" doc:"Retry budget of a check/retry step (attempts including the first)."`
	CheckPath   string            `json:"check_path,omitempty" doc:"Check script of a check step, as authored."`
	Gate        *WorkflowRuleGate `json:"gate,omitempty" doc:"Human or async gate that must close before this step runs."`
	Target      string            `json:"target,omitempty" doc:"Routing target (pc.run_target) with formula defaults applied."`
	Teardown    bool              `json:"teardown,omitempty" doc:"Runs regardless of outcome (scope teardown)."`
	Metadata    map[string]string `json:"metadata,omitempty" doc:"Non-pc.* step metadata, e.g. a pack's own phase/verdict labels."`
}

// WorkflowRuleGate is a gate guarding a step.
type WorkflowRuleGate struct {
	Type    string `json:"type"`
	ID      string `json:"id,omitempty"`
	Timeout string `json:"timeout,omitempty"`
}

// WorkflowRuleVar is a declared formula variable.
type WorkflowRuleVar struct {
	Name        string `json:"name"`
	Default     string `json:"default,omitempty"`
	Description string `json:"description,omitempty"`
}

// WorkflowCardStep is the state of one step of a live card.
type WorkflowCardStep struct {
	Step      string `json:"step" doc:"Authored step id."`
	Bead      string `json:"bead"`
	Status    string `json:"status"`
	Attempt   int    `json:"attempt,omitempty"`
	Verdict   string `json:"verdict,omitempty" doc:"Verdict the worker recorded (metadata inbox.judgement / verdict), if any."`
	Outcome   string `json:"outcome,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
}

// WorkflowCard is one workflow run of the formula and where it is now.
type WorkflowCard struct {
	Root      string             `json:"root" doc:"Workflow root bead."`
	Card      string             `json:"card,omitempty" doc:"Work bead the run was slung onto."`
	Title     string             `json:"title"`
	Status    string             `json:"status"`
	Outcome   string             `json:"outcome,omitempty"`
	Current   []string           `json:"current" doc:"Authored step ids the card is on now (open or in progress, unblocked first)."`
	Waiting   string             `json:"waiting,omitempty" doc:"human when an open human gate blocks the card."`
	Attempt   int                `json:"attempt,omitempty" doc:"Highest check/retry attempt reached."`
	Vars      map[string]string  `json:"vars,omitempty"`
	Steps     []WorkflowCardStep `json:"steps"`
	StartedAt string             `json:"started_at,omitempty"`
	UpdatedAt string             `json:"updated_at,omitempty"`
}

// WorkflowRulesFormula describes one formula and its rule list.
type WorkflowRulesFormula struct {
	Name        string             `json:"name"`
	Description string             `json:"description"`
	Source      string             `json:"source,omitempty" doc:"Formula file the city resolved."`
	Vars        []WorkflowRuleVar  `json:"vars"`
	Steps       []WorkflowRuleStep `json:"steps"`
	Rules       map[string]any     `json:"rules,omitempty" doc:"Rule list exported by the pack (plasmacity.rules.v1), verbatim."`
	RulesError  string             `json:"rules_error,omitempty" doc:"Why the rule list is missing, when a describe script is declared but failed."`
	RulesScript string             `json:"rules_script,omitempty" doc:"Resolved describe script path."`
	Cards       []WorkflowCard     `json:"cards"`
}

// WorkflowRulesResponse is the body of GET /v0/city/{cityName}/workflow-rules.
type WorkflowRulesResponse struct {
	Formulas []WorkflowRulesFormula `json:"formulas"`
	Partial  bool                   `json:"partial"`
	Errors   []string               `json:"errors,omitempty"`
}

func (s *Server) humaHandleWorkflowRules(ctx context.Context, input *WorkflowRulesInput) (*struct {
	Body WorkflowRulesResponse
}, error,
) {
	cfg := s.state.Config()
	if cfg == nil {
		return nil, apierr.ServiceUnavailable.Msg("config is unavailable")
	}
	paths := cfg.FormulaLayers.City
	parser := formula.NewParser(paths...).SetSource(formula.SourceFromEnv())
	names := discoverFormulaNamesFromSource(parser.Source(), paths)
	want := strings.TrimSpace(input.Formula)

	type picked struct {
		f   *formula.Formula
		raw *formula.Formula
	}
	var chosen, workflows []picked
	for _, name := range names {
		if want != "" && name != want {
			continue
		}
		raw, err := parser.LoadByName(name)
		if err != nil {
			continue
		}
		resolved, err := parser.Resolve(raw)
		if err != nil || resolved.Type != formula.TypeWorkflow {
			continue
		}
		p := picked{f: resolved, raw: raw}
		workflows = append(workflows, p)
		if _, ok := resolved.Metadata[rulesDescribeMetadataKey]; ok {
			chosen = append(chosen, p)
		}
	}
	if want != "" || len(chosen) == 0 {
		chosen = workflows
	}
	if want != "" && len(chosen) == 0 {
		return nil, apierr.FormulaNotFound.Msg("formula " + want + " not found")
	}

	resp := WorkflowRulesResponse{Formulas: make([]WorkflowRulesFormula, 0, len(chosen))}
	runs, runErrs := s.workflowRuleRuns()
	resp.Errors = append(resp.Errors, runErrs...)
	for _, p := range chosen {
		out := WorkflowRulesFormula{
			Name:        p.f.Formula,
			Description: strings.TrimSpace(p.f.Description),
			Source:      p.f.Source,
			Vars:        workflowRuleVars(p.f.Vars),
			Steps:       workflowRuleSteps(p.f),
			Cards:       []WorkflowCard{},
		}
		if rawScript, ok := p.f.Metadata[rulesDescribeMetadataKey].(string); ok && strings.TrimSpace(rawScript) != "" {
			script, rules, err := s.runRulesDescribe(ctx, paths, p.f.Source, strings.TrimSpace(rawScript))
			out.RulesScript = script
			if err != nil {
				out.RulesError = err.Error()
				resp.Partial = true
			} else {
				out.Rules = rules
			}
		}
		out.Cards = append(out.Cards, runs[p.f.Formula]...)
		resp.Formulas = append(resp.Formulas, out)
	}
	if len(resp.Errors) > 0 {
		resp.Partial = true
	}
	return &struct {
		Body WorkflowRulesResponse
	}{Body: resp}, nil
}

func workflowRuleVars(vars map[string]*formula.VarDef) []WorkflowRuleVar {
	out := make([]WorkflowRuleVar, 0, len(vars))
	for name, v := range vars {
		item := WorkflowRuleVar{Name: name}
		if v != nil {
			item.Description = v.Description
			if v.Default != nil {
				item.Default = *v.Default
			}
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// workflowRuleSteps flattens the authored steps (children after their parent)
// with routing targets substituted from the formula's variable defaults.
func workflowRuleSteps(f *formula.Formula) []WorkflowRuleStep {
	defaults := map[string]string{}
	for name, v := range f.Vars {
		if v != nil && v.Default != nil {
			defaults[name] = *v.Default
		}
	}
	var out []WorkflowRuleStep
	var walk func(steps []*formula.Step, parent string)
	walk = func(steps []*formula.Step, parent string) {
		for _, st := range steps {
			if st == nil {
				continue
			}
			item := WorkflowRuleStep{
				ID:        st.ID,
				Title:     formula.Substitute(st.Title, defaults),
				Parent:    parent,
				Needs:     append(append([]string{}, st.Needs...), st.DependsOn...),
				Condition: st.Condition,
				Kind:      "task",
				Target:    formula.Substitute(st.Metadata[beadmeta.RunTargetMetadataKey], defaults),
			}
			switch {
			case st.Ralph != nil:
				item.Kind = "check"
				item.MaxAttempts = st.Ralph.MaxAttempts
				if st.Ralph.Check != nil {
					item.CheckPath = st.Ralph.Check.Path
				}
			case st.Retry != nil:
				item.Kind = "retry"
				item.MaxAttempts = st.Retry.MaxAttempts
			case st.Drain != nil:
				item.Kind = "drain"
			}
			if k := strings.TrimSpace(st.Metadata[beadmeta.KindMetadataKey]); k == "scope" || k == "cleanup" {
				item.Kind = k
			}
			if strings.TrimSpace(st.Metadata[beadmeta.ScopeRoleMetadataKey]) == "teardown" {
				item.Teardown = true
			}
			if st.Gate != nil {
				item.Gate = &WorkflowRuleGate{Type: st.Gate.Type, ID: st.Gate.ID, Timeout: st.Gate.Timeout}
			}
			for k, v := range st.Metadata {
				if strings.HasPrefix(k, "pc.") {
					continue
				}
				if item.Metadata == nil {
					item.Metadata = map[string]string{}
				}
				item.Metadata[k] = formula.Substitute(v, defaults)
			}
			out = append(out, item)
			walk(st.Children, st.ID)
		}
	}
	walk(f.Steps, "")
	return out
}

// runRulesDescribe resolves and runs the formula's describe script. The
// script runs with the city runtime environment (PC_CITY etc.), no stdin, a
// short timeout, and a byte cap; it must print one JSON object.
func (s *Server) runRulesDescribe(ctx context.Context, layers []string, source, raw string) (string, map[string]any, error) {
	script := resolveRulesDescribePath(layers, source, raw)
	if script == "" {
		return "", nil, errors.New("rules_describe " + raw + ": not found in any formula layer")
	}
	cctx, cancel := context.WithTimeout(ctx, rulesDescribeTimeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, script)
	cmd.Dir = filepath.Dir(script)
	cityPath := s.state.CityPath()
	cmd.Env = append(os.Environ(), citylayout.CityRuntimeEnv(cityPath)...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &limitedBuffer{buf: &stdout, max: rulesDescribeMaxBytes}
	cmd.Stderr = &limitedBuffer{buf: &stderr, max: 4096}
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = strings.TrimSpace(stdout.String())
		}
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return script, nil, errors.New("rules_describe failed: " + err.Error() + ": " + msg)
	}
	body := bytes.TrimSpace(stdout.Bytes())
	var rules map[string]any
	if err := json.Unmarshal(body, &rules); err != nil {
		return script, nil, errors.New("rules_describe printed invalid JSON: " + err.Error())
	}
	return script, rules, nil
}

func resolveRulesDescribePath(layers []string, source, raw string) string {
	if filepath.IsAbs(raw) {
		return existingFile(raw)
	}
	clean := filepath.ToSlash(filepath.Clean(raw))
	if rel, ok := strings.CutPrefix(clean, "../assets/"); ok && rel != "" && !strings.HasPrefix(rel, "../") {
		winner := ""
		for _, layer := range layers {
			if p := existingFile(filepath.Join(filepath.Dir(layer), "assets", filepath.FromSlash(rel))); p != "" {
				winner = p
			}
		}
		if winner != "" {
			return winner
		}
	}
	if source != "" {
		return existingFile(filepath.Join(filepath.Dir(source), filepath.FromSlash(raw)))
	}
	return ""
}

func existingFile(p string) string {
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		return ""
	}
	return p
}

type limitedBuffer struct {
	buf *bytes.Buffer
	max int
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	if room := l.max - l.buf.Len(); room > 0 {
		if len(p) > room {
			l.buf.Write(p[:room])
		} else {
			l.buf.Write(p)
		}
	}
	return len(p), nil
}

// workflowRuleRunsPerFormula caps how many runs the view shows per formula.
const workflowRuleRunsPerFormula = 30

// workflowRuleRuns groups workflow runs by formula name with each run's
// per-step state, newest first, capped per formula.
//
// The order and the cap depend only on the root (open before closed, then
// newest first), so they are applied to the roots BEFORE any per-run read:
// a run that would be cut never costs a store round trip. The per-run reads
// that remain are batched per store (see buildWorkflowCards) — on a bd-backed
// city every read is a bd subprocess, and the per-step DepList/Get walk this
// replaced cost ~60 of them per stalled card (calabii, 2026-12-17: 30-47 s).
func (s *Server) workflowRuleRuns() (map[string][]WorkflowCard, []string) {
	var errs []string
	seen := map[string]bool{}
	byName := map[string][]workflowRunCandidate{}
	for _, info := range workflowStores(s.state) {
		if info.store == nil {
			continue
		}
		live := beads.HandlesFor(info.store).Live
		roots, err := live.List(beads.ListQuery{
			Metadata:      map[string]string{beadmeta.KindMetadataKey: "workflow"},
			IncludeClosed: true,
			TierMode:      beads.TierBoth,
		})
		if err != nil {
			errs = append(errs, info.ref+": "+err.Error())
			continue
		}
		for _, root := range roots {
			name := strings.TrimSpace(root.Metadata[beadmeta.FormulaNameMetadataKey])
			if name == "" || seen[root.ID] {
				continue
			}
			seen[root.ID] = true
			byName[name] = append(byName[name], workflowRunCandidate{
				storeRef: info.ref,
				store:    info.store,
				live:     live,
				root:     root,
				name:     name,
			})
		}
	}
	names := make([]string, 0, len(byName))
	for name, cands := range byName {
		names = append(names, name)
		sort.SliceStable(cands, func(i, j int) bool {
			return workflowRunLess(cands[i].root.Status, workflowRunStartedAt(cands[i].root),
				cands[j].root.Status, workflowRunStartedAt(cands[j].root))
		})
	}
	sort.Strings(names)

	out := map[string][]WorkflowCard{}
	next := map[string]int{}
	// A run whose read fails is reported and skipped, and the next one in
	// order takes its place, so rounds continue until every formula has its
	// cap or runs out of candidates.
	for {
		var batch []workflowRunCandidate
		for _, name := range names {
			cands := byName[name]
			for need := workflowRuleRunsPerFormula - len(out[name]); need > 0 && next[name] < len(cands); need-- {
				batch = append(batch, cands[next[name]])
				next[name]++
			}
		}
		if len(batch) == 0 {
			break
		}
		cards, cardErrs := buildWorkflowCards(batch)
		for i, cand := range batch {
			if cardErrs[i] != nil {
				errs = append(errs, cand.root.ID+": "+cardErrs[i].Error())
				continue
			}
			out[cand.name] = append(out[cand.name], cards[i])
		}
	}
	for name, cards := range out {
		sort.SliceStable(cards, func(i, j int) bool {
			return workflowRunLess(cards[i].Status, cards[i].StartedAt, cards[j].Status, cards[j].StartedAt)
		})
		out[name] = cards
	}
	return out, errs
}

// workflowRunLess orders runs open before closed, then newest first.
func workflowRunLess(statusI, startedI, statusJ, startedJ string) bool {
	if (statusI == "closed") != (statusJ == "closed") {
		return statusJ == "closed"
	}
	return startedI > startedJ
}

// workflowRunStartedAt is the card's StartedAt for a root.
func workflowRunStartedAt(root beads.Bead) string {
	if root.CreatedAt.IsZero() {
		return ""
	}
	return root.CreatedAt.UTC().Format(time.RFC3339)
}

// authoredStepID maps a compiled step ref back to the authored step id:
// "f.vr-loop.iteration.2.verify" → "verify", "f.gate-merge" → gate of
// "merge", "f.merge" → "merge". Bookkeeping refs return "".
func authoredStepID(formulaName, ref string) (string, bool) {
	ref = strings.TrimPrefix(ref, formulaName+".")
	if strings.HasSuffix(ref, "-scope-check") || strings.HasSuffix(ref, ".spec") || ref == "workflow-finalize" {
		return "", false
	}
	parts := strings.Split(ref, ".")
	for i := 0; i+1 < len(parts); i++ {
		if parts[i] == "iteration" || parts[i] == "attempt" {
			if _, err := strconv.Atoi(parts[i+1]); err == nil {
				if i+2 < len(parts) {
					return parts[len(parts)-1], false
				}
				return parts[i-1], false
			}
		}
	}
	last := parts[len(parts)-1]
	if g, ok := strings.CutPrefix(last, "gate-"); ok {
		return g, true
	}
	return last, false
}

// workflowCardReader is what assembling a card reads besides its members: a
// bead by id and a bead's down dependencies. beads.LiveReader satisfies it;
// buildWorkflowCards hands in a lookup that answers from batched reads first.
type workflowCardReader interface {
	Get(id string) (beads.Bead, error)
	DepList(id, direction string) ([]beads.Dep, error)
}

// workflowCardMembers lists every bead of a run. Read live: the view's whole
// point is where each card is right now, and a cached read lags worker closes
// on a busy city.
func workflowCardMembers(store beads.LiveReader, rootID string) ([]beads.Bead, error) {
	return store.List(beads.ListQuery{
		Metadata:      map[string]string{beadmeta.RootBeadIDMetadataKey: rootID},
		IncludeClosed: true,
		TierMode:      beads.TierBoth,
	})
}

func workflowCardFor(store workflowCardReader, root beads.Bead, members []beads.Bead) WorkflowCard {
	name := strings.TrimSpace(root.Metadata[beadmeta.FormulaNameMetadataKey])
	card := WorkflowCard{
		Root:    root.ID,
		Title:   root.Title,
		Status:  root.Status,
		Outcome: root.Metadata[beadmeta.OutcomeMetadataKey],
		Current: []string{},
		Steps:   []WorkflowCardStep{},
		Vars:    map[string]string{},
	}
	card.StartedAt = workflowRunStartedAt(root)
	if !root.UpdatedAt.IsZero() {
		card.UpdatedAt = root.UpdatedAt.UTC().Format(time.RFC3339)
	}
	for k, v := range root.Metadata {
		if n, ok := strings.CutPrefix(k, "pc.var."); ok && !strings.HasPrefix(n, "binding_") && n != "convoy_id" && n != "rig_name" {
			card.Vars[n] = v
		}
	}
	if src := strings.TrimSpace(root.Metadata[beadmeta.SourceBeadIDMetadataKey]); src != "" {
		card.Card = src
	} else if convoyID := strings.TrimSpace(root.Metadata[beadmeta.InputConvoyIDMetadataKey]); convoyID != "" {
		if deps, err := store.DepList(convoyID, "down"); err == nil {
			for _, d := range deps {
				if d.Type == "tracks" && d.DependsOnID != "" {
					card.Card = d.DependsOnID
					break
				}
			}
		}
	}
	if card.Card != "" {
		if b, err := store.Get(card.Card); err == nil && strings.TrimSpace(b.Title) != "" {
			card.Title = b.Title
		}
	}
	current := map[string]bool{}
	openGates := map[string]string{}
	stepBead := map[string][]beads.Bead{}
	for _, b := range members {
		ref := strings.TrimSpace(b.Metadata[beadmeta.StepRefMetadataKey])
		if ref == "" || b.ID == root.ID {
			continue
		}
		kind := strings.TrimSpace(b.Metadata[beadmeta.KindMetadataKey])
		if kind == "scope-check" || kind == "spec" || kind == "workflow-finalize" {
			continue
		}
		step, isGate := authoredStepID(name, ref)
		if step == "" {
			continue
		}
		attempt, _ := strconv.Atoi(b.Metadata[beadmeta.AttemptMetadataKey])
		if attempt > card.Attempt {
			card.Attempt = attempt
		}
		if isGate || b.Type == "gate" {
			// A gate exists from the start; the card is only waiting on it once
			// everything else the guarded step needs is done.
			if b.Status != "closed" {
				openGates[step] = b.ID
			}
			continue
		}
		stepBead[step] = append(stepBead[step], b)
		cs := WorkflowCardStep{
			Step:    step,
			Bead:    b.ID,
			Status:  b.Status,
			Attempt: attempt,
			Outcome: b.Metadata[beadmeta.OutcomeMetadataKey],
			Verdict: firstNonEmpty(b.Metadata["inbox.judgement"], b.Metadata["verdict"], b.Metadata["review.verdict"]),
		}
		if !b.UpdatedAt.IsZero() {
			cs.UpdatedAt = b.UpdatedAt.UTC().Format(time.RFC3339)
		}
		card.Steps = append(card.Steps, cs)
		if b.Status == "in_progress" && kind != "scope" && kind != "ralph" && kind != "retry" {
			current[step] = true
		}
	}
	for step, gateID := range openGates {
		for _, guarded := range stepBead[step] {
			if guarded.Status == "closed" || !onlyBlockedBy(store, guarded.ID, gateID) {
				continue
			}
			card.Waiting = "human"
			current["gate:"+step] = true
		}
	}
	sort.SliceStable(card.Steps, func(i, j int) bool {
		if card.Steps[i].Attempt != card.Steps[j].Attempt {
			return card.Steps[i].Attempt < card.Steps[j].Attempt
		}
		return card.Steps[i].UpdatedAt < card.Steps[j].UpdatedAt
	})
	if len(current) == 0 && card.Status != "closed" {
		// Nothing in progress: the card is on the earliest open leaf step
		// whose blockers are done (ready but not yet claimed).
		for _, cs := range card.Steps {
			if cs.Status == "open" && !hasOpenBlocker(store, cs.Bead) {
				current[cs.Step] = true
			}
		}
	}
	for k := range current {
		card.Current = append(card.Current, k)
	}
	sort.Strings(card.Current)
	return card
}

// onlyBlockedBy reports whether id's sole open blocker is gateID.
func onlyBlockedBy(store workflowCardReader, id, gateID string) bool {
	deps, err := store.DepList(id, "down")
	if err != nil {
		return false
	}
	gated := false
	for _, d := range deps {
		if d.Type != "blocks" || d.DependsOnID == "" {
			continue
		}
		if d.DependsOnID == gateID {
			gated = true
			continue
		}
		if b, err := store.Get(d.DependsOnID); err == nil && b.Status != "closed" {
			return false
		}
	}
	return gated
}

func hasOpenBlocker(store workflowCardReader, id string) bool {
	deps, err := store.DepList(id, "down")
	if err != nil {
		return false
	}
	for _, d := range deps {
		if d.Type != "blocks" || d.DependsOnID == "" {
			continue
		}
		b, err := store.Get(d.DependsOnID)
		if err == nil && b.Status != "closed" {
			return true
		}
	}
	return false
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
