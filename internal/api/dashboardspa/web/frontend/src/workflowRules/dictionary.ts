// 판정 사전: every verdict of the pack's rule list, grouped by its action's
// group (자동 진행 / 자동 반복 / 사람 판단 / 대기 …) and, inside a group, by
// action. All wording — group labels, action names, action notes, verdict
// notes — is read from the rule list as is; nothing here names a verdict.
// Common verdicts (the same line in every phase) are listed once.

import type { RuleAction, RuleList, Tone } from './model';

export interface DictRow {
  verdict: string;
  /** The phase this line belongs to; '' for a common verdict. */
  phase: string;
  note: string;
}

export interface DictAction {
  /** The action id from the rule rows (an action missing from the list still shows). */
  id: string;
  action: RuleAction | null;
  rows: DictRow[];
}

export interface DictGroup {
  /** The group id ('' when the action is not in the list or has no group). */
  id: string;
  label: string;
  tone: Tone;
  actions: DictAction[];
}

export function verdictDictionary(list: RuleList): DictGroup[] {
  const phaseOrder = (p: string) => {
    const i = list.phases.indexOf(p);
    return i < 0 ? list.phases.length : i;
  };
  const byAction = new Map<string, DictRow[]>();
  const seenCommon = new Set<string>();
  for (const r of list.rules) {
    if (r.common) {
      if (seenCommon.has(r.verdict)) continue;
      seenCommon.add(r.verdict);
    }
    const rows = byAction.get(r.action) ?? [];
    rows.push({ verdict: r.verdict, phase: r.common ? '' : r.phase, note: r.note });
    byAction.set(r.action, rows);
  }
  for (const rows of byAction.values()) {
    // Phase lines in phase order (stable within a phase), common lines last.
    rows.sort(
      (a, b) =>
        Number(a.phase === '') - Number(b.phase === '') ||
        phaseOrder(a.phase) - phaseOrder(b.phase),
    );
  }

  const actionIds = [
    ...list.actions.map((a) => a.id).filter((id) => byAction.has(id)),
    ...[...byAction.keys()].filter((id) => !list.actions.some((a) => a.id === id)),
  ];
  const groups: DictGroup[] = list.groups.map((g) => ({ ...g, actions: [] }));
  const other: DictGroup = { id: '', label: '', tone: 'muted', actions: [] };
  for (const id of actionIds) {
    const action = list.actions.find((a) => a.id === id) ?? null;
    let group = action ? groups.find((g) => g.id === action.group) : undefined;
    if (group === undefined && action && action.group) {
      group = { id: action.group, label: action.group, tone: 'muted', actions: [] };
      groups.push(group);
    }
    (group ?? other).actions.push({ id, action, rows: byAction.get(id) ?? [] });
  }
  if (other.actions.length > 0) groups.push(other);
  return groups.filter((g) => g.actions.length > 0);
}
