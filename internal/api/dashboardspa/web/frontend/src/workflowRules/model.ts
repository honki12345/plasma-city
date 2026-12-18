// Reads a pack's rule list (plasmacity.rules.v1, GET /workflow-rules)
// defensively. Nothing here knows any particular pack. The rule screens
// themselves are pack tabs (formula [metadata] dashboard_tab); this parser
// stays only for the cards tab, which names a card's verdict from the list.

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
