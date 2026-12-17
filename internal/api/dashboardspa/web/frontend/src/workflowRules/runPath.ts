// Where one run (a workflow card) sits in its pack's phase order, read from
// GET /workflow-rules: the formula steps (which steps belong to which phase,
// through step metadata `rules.flow` / `rules.phase`), the card's step beads
// (status, outcome, verdict per step) and the rule list (phase × verdict →
// action, jump, where a stop goes). Read only — nothing here acts on a card,
// and nothing names a particular pack.

import type {
  WorkflowCard,
  WorkflowCardStep,
  WorkflowRuleStep,
} from 'gas-city-dashboard-shared/pc-supervisor';
import type { RuleAction, RuleList, RuleRow } from './model';

export type PhaseStatus = 'done' | 'current' | 'skipped' | 'failed' | 'pending';

export interface PhasePathItem {
  phase: string;
  status: PhaseStatus;
  /** The latest verdict recorded for this phase that the rule list knows ('' if none). */
  verdict: string;
  /** Highest attempt number seen on this phase's steps (null when unknown). */
  attempt: number | null;
  /** The rule row (phase, verdict) — the line of the rule table that decided. */
  rule: RuleRow | null;
  action: RuleAction | null;
  /** Where the rule sends the card for that verdict, as a short reading. */
  goes: GoReading | null;
  /** The phase the card actually reached next ('' if none yet). */
  next: string;
}

export type GoReading =
  | { kind: 'jump'; phase: string }
  | { kind: 'ask' }
  | { kind: 'end' }
  | { kind: 'label'; text: string };

/** Step ids that belong to a phase: check steps by `rules.flow` (which may
 *  name several phases joined with "·", e.g. 검증·리뷰) and work steps by
 *  `rules.phase`. Helper steps (곁가지·고치기) are left out. */
export function phaseStepIds(steps: readonly WorkflowRuleStep[], phase: string): string[] {
  const ids: string[] = [];
  for (const s of steps) {
    const md = s.metadata ?? {};
    if (md['inbox.helper']) continue;
    const flow = md['rules.flow'];
    if (flow && flow.split('·').includes(phase)) ids.push(s.id);
    else if (md['rules.phase'] === phase) ids.push(s.id);
  }
  return ids;
}

function isWorkStep(steps: readonly WorkflowRuleStep[], id: string): boolean {
  return (steps.find((s) => s.id === id)?.metadata ?? {})['rules.phase'] !== undefined;
}

function byTime(a: WorkflowCardStep, b: WorkflowCardStep): number {
  return (a.updated_at ?? '').localeCompare(b.updated_at ?? '');
}

function phaseStatus(entries: WorkflowCardStep[], current: boolean): PhaseStatus {
  if (current) return 'current';
  if (entries.length === 0) return 'pending';
  const closed = entries.filter((e) => e.status === 'closed');
  if (closed.length === entries.length) {
    if (closed.every((e) => e.outcome === 'skipped')) return 'skipped';
    if (closed.some((e) => e.outcome === 'fail' || e.outcome === 'failed')) return 'failed';
    return 'done';
  }
  // Some step beads are still open but none is the card's current step:
  // read the newest closed step that carries a verdict (a pass moved on, a
  // fail sent the card back); without one the phase has not started.
  const last = [...closed]
    .sort(byTime)
    .reverse()
    .find((e) => e.verdict);
  if (last === undefined) return 'pending';
  return last.outcome === 'fail' || last.outcome === 'failed' ? 'failed' : 'done';
}

function readGo(list: RuleList, verdict: string, action: RuleAction | null): GoReading | null {
  const jump = list.jump[verdict];
  if (jump) return { kind: 'jump', phase: jump };
  if (action === null) return null;
  if (action.go === 'stop') {
    const dest = list.stopJudgement[verdict] ?? list.stopDest[action.id];
    if (dest === 'end') return { kind: 'end' };
    if (dest === 'human') return { kind: 'ask' };
  }
  return action.goLabel ? { kind: 'label', text: action.goLabel } : null;
}

/** The step ids a `card.current` entry stands for: a gate's step, a helper
 *  step's own step (`implement-side` → `implement`, so the side work shows on
 *  the phase it serves) and the enclosing steps of a nested id
 *  (`vr-loop.iteration.3.fix` → `vr-loop.iteration.3`, `vr-loop`). */
export function currentStepIds(entry: string): string[] {
  const id = entry.startsWith('gate:') ? entry.slice(5) : entry;
  const out = [id];
  if (id.endsWith('-side')) out.push(id.slice(0, -'-side'.length));
  const parts = id.split('.');
  for (let i = parts.length - 1; i > 0; i--) out.push(parts.slice(0, i).join('.'));
  return out;
}

/** The card's path through the rule list's phases, one item per phase in order. */
export function runRulePath(
  steps: readonly WorkflowRuleStep[],
  list: RuleList,
  card: WorkflowCard,
): PhasePathItem[] {
  const current = new Set((card.current ?? []).flatMap((c) => currentStepIds(c)));
  const cardSteps = card.steps ?? [];
  const items = list.phases.map((phase): PhasePathItem => {
    const ids = phaseStepIds(steps, phase);
    const idSet = new Set(ids);
    const entries = cardSteps.filter((e) => idSet.has(e.step));
    const known = (v: string | undefined) =>
      v !== undefined && v !== '' && list.rules.some((r) => r.phase === phase && r.verdict === v);
    // Work-step verdicts first (a shared check such as 검증·리뷰 carries
    // either phase's verdict), newest first; only verdicts this phase has.
    const sorted = [...entries].sort(byTime).reverse();
    const verdict =
      sorted.find((e) => isWorkStep(steps, e.step) && known(e.verdict))?.verdict ??
      sorted.find((e) => known(e.verdict))?.verdict ??
      '';
    const attempts = entries
      .map((e) => e.attempt)
      .filter((a): a is number => typeof a === 'number');
    const rule = verdict
      ? (list.rules.find((r) => r.phase === phase && r.verdict === verdict) ?? null)
      : null;
    const action = rule ? (list.actions.find((a) => a.id === rule.action) ?? null) : null;
    return {
      phase,
      status: phaseStatus(
        entries,
        ids.some((id) => current.has(id)),
      ),
      verdict,
      attempt: attempts.length > 0 ? Math.max(...attempts) : null,
      rule,
      action,
      goes: verdict ? readGo(list, verdict, action) : null,
      next: '',
    };
  });
  // The phase actually reached next: the first later phase that is not
  // skipped or still waiting.
  items.forEach((item, i) => {
    if (item.status !== 'done') return;
    const later = items.slice(i + 1).find((x) => x.status !== 'skipped' && x.status !== 'pending');
    item.next = later?.phase ?? '';
  });
  return items;
}
