// Pure model for the Workflow & rules view: lays a formula's authored steps
// out as ordered columns and reads the pack's rule list (plasmacity.rules.v1,
// docs/guides/workflow-rules-view.md) defensively. Nothing here knows any
// particular pack: phase/verdict links come from step metadata `rules.phase`
// / `rules.done`, everything else from the formula and the rule list.

import type {
  WorkflowCard,
  WorkflowRuleStep,
  WorkflowRulesFormula,
} from 'gas-city-dashboard-shared/pc-supervisor';

export type Tone = 'auto' | 'human' | 'condition' | 'muted';

export interface RuleGroup {
  id: string;
  label: string;
  tone: Tone;
}

export interface RuleAction {
  id: string;
  name: string;
  group: string;
  go: string;
  goLabel: string;
  limit: number | null;
  over: string;
  human: boolean;
  note: string;
}

export interface RuleRow {
  phase: string;
  verdict: string;
  action: string;
  note: string;
  common: boolean;
}

export interface RuleGate {
  phase: string;
  verdict: string;
  approveText: string;
  ask: string;
}

export interface RuleLimit {
  id: string;
  label: string;
  value: string;
}

export interface RulePass {
  phase: string;
  change: string;
  needs: string[];
}

export interface RuleList {
  title: string;
  source: string;
  updatedAt: string;
  phases: string[];
  groups: RuleGroup[];
  actions: RuleAction[];
  rules: RuleRow[];
  gates: RuleGate[];
  limits: RuleLimit[];
  pass: RulePass[];
  /** Verdicts that skip ahead to a later phase: verdict → phase. */
  jump: Record<string, string>;
  /** Where a stopping action sends the card: action id → `human` | `end`. */
  stopDest: Record<string, string>;
  /** Per-verdict exceptions to stopDest: verdict → `human` | `end`. */
  stopJudgement: Record<string, string>;
}

const TONES: ReadonlySet<string> = new Set(['auto', 'human', 'condition', 'muted']);

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function strMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(rec(v))) if (str(x) !== '') out[k] = str(x);
  return out;
}

function rec(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

/** Parse the pack's rule list. Unknown fields are ignored; bad rows are dropped. */
export function parseRuleList(raw: unknown): RuleList | null {
  const r = rec(raw);
  if (Object.keys(r).length === 0) return null;
  const groups = arr(r.groups).map((g) => {
    const x = rec(g);
    const tone = str(x.tone);
    return {
      id: str(x.id),
      label: str(x.label) || str(x.id),
      tone: (TONES.has(tone) ? tone : 'muted') as Tone,
    };
  });
  const actions = arr(r.actions)
    .map((a) => {
      const x = rec(a);
      return {
        id: str(x.id),
        name: str(x.name) || str(x.id),
        group: str(x.group),
        go: str(x.go),
        goLabel: str(x.go_label) || str(x.go),
        limit: typeof x.limit === 'number' ? x.limit : null,
        over: str(x.over),
        human: x.human === true,
        note: str(x.note),
      };
    })
    .filter((a) => a.id !== '');
  const rules = arr(r.rules)
    .map((row) => {
      const x = rec(row);
      return {
        phase: str(x.phase),
        verdict: str(x.verdict),
        action: str(x.action),
        note: str(x.note),
        common: x.common === true,
      };
    })
    .filter((x) => x.phase !== '' && x.verdict !== '');
  const phases = arr(r.phases).map(str).filter(Boolean);
  for (const row of rules) if (!phases.includes(row.phase)) phases.push(row.phase);
  return {
    title: str(r.title),
    source: str(r.source),
    updatedAt: str(r.updated_at),
    phases,
    groups,
    actions,
    rules,
    gates: arr(r.gates).map((g) => {
      const x = rec(g);
      return {
        phase: str(x.phase),
        verdict: str(x.verdict),
        approveText: str(x.approve_text),
        ask: str(x.ask),
      };
    }),
    limits: arr(r.limits).map((l) => {
      const x = rec(l);
      return { id: str(x.id), label: str(x.label) || str(x.id), value: str(x.value) };
    }),
    pass: arr(r.pass).map((p) => {
      const x = rec(p);
      return { phase: str(x.phase), change: str(x.change), needs: arr(x.needs).map(str) };
    }),
    jump: strMap(r.jump),
    stopDest: strMap(r.stop_dest),
    stopJudgement: strMap(r.stop_judgement),
  };
}

/** Tone of an action, through its group. */
export function actionTone(list: RuleList, actionId: string): Tone {
  const action = list.actions.find((a) => a.id === actionId);
  if (!action) return 'muted';
  return list.groups.find((g) => g.id === action.group)?.tone ?? 'muted';
}

/** Rule rows for one phase, common verdicts last. */
export function rulesForPhase(list: RuleList, phase: string, includeCommon: boolean): RuleRow[] {
  return list.rules
    .filter((r) => r.phase === phase && (includeCommon || !r.common))
    .sort((a, b) => Number(a.common) - Number(b.common));
}

export interface FlowNode {
  step: WorkflowRuleStep;
  children: WorkflowRuleStep[][]; // check/retry body as ordered columns
}

/**
 * Order top-level steps into columns by their `needs` (longest-path layering).
 * Scope bodies (pc.kind=scope) are bookkeeping and dropped; teardown steps go
 * last. Children of a check/retry step are layered the same way inside it.
 */
export function layoutSteps(steps: WorkflowRuleStep[]): FlowNode[][] {
  const top = steps.filter((s) => !s.parent && s.kind !== 'scope');
  const columns = layer(top).map((col) =>
    col.map((step) => ({
      step,
      children: layer(steps.filter((s) => s.parent === step.id)),
    })),
  );
  // teardown last: pull any teardown step out to its own final column
  const teardown: FlowNode[] = [];
  const kept = columns
    .map((col) =>
      col.filter((n) => {
        if (n.step.teardown) {
          teardown.push(n);
          return false;
        }
        return true;
      }),
    )
    .filter((col) => col.length > 0);
  if (teardown.length > 0) kept.push(teardown);
  return kept;
}

function layer(steps: WorkflowRuleStep[]): WorkflowRuleStep[][] {
  const ids = new Set(steps.map((s) => s.id));
  const depth = new Map<string, number>();
  const byId = new Map(steps.map((s) => [s.id, s]));
  const visit = (id: string, seen: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const s = byId.get(id);
    const needs = (s?.needs ?? []).filter((n) => ids.has(n));
    const d = needs.length === 0 ? 0 : 1 + Math.max(...needs.map((n) => visit(n, seen)));
    depth.set(id, d);
    return d;
  };
  for (const s of steps) visit(s.id, new Set());
  const cols: WorkflowRuleStep[][] = [];
  for (const s of steps) {
    const d = depth.get(s.id) ?? 0;
    (cols[d] ??= []).push(s);
  }
  return cols.filter((c) => c !== undefined && c.length > 0);
}

/** `rules.phase` · `rules.done` labels a step links to in the rule list. */
export function stepRuleLink(step: WorkflowRuleStep): { phase: string; verdict: string } | null {
  const phase = step.metadata?.['rules.phase'];
  if (!phase) return null;
  return { phase, verdict: step.metadata?.['rules.done'] ?? '' };
}

/** Which cards sit on a step now (gate positions are keyed "gate:<step>"). */
export function cardsOnStep(cards: WorkflowCard[], stepId: string): WorkflowCard[] {
  return cards.filter((c) => (c.current ?? []).includes(stepId));
}

export function cardsAtGate(cards: WorkflowCard[], stepId: string): WorkflowCard[] {
  return cards.filter((c) => (c.current ?? []).includes(`gate:${stepId}`));
}

/** The current step a card is on, as display text. */
export function cardPosition(formula: WorkflowRulesFormula, card: WorkflowCard): string {
  if (card.status === 'closed')
    return card.outcome === 'pass' ? '끝남' : `끝남 (${card.outcome || '결과 없음'})`;
  const titles = new Map((formula.steps ?? []).map((s) => [s.id, s.title]));
  const names = (card.current ?? []).map((c) =>
    c.startsWith('gate:')
      ? `${titles.get(c.slice(5)) ?? c.slice(5)} 승인 대기`
      : (titles.get(c) ?? c),
  );
  return names.length > 0 ? names.join(' · ') : '다음 단계 준비 중';
}

/** A short reading of a condition such as "{{hotfix}} == yes". */
export function conditionText(cond: string | undefined): string {
  if (!cond) return '';
  return cond.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, '$1');
}
