import { describe, expect, it } from 'vitest';
import type { WorkflowCard, WorkflowRuleStep } from 'gas-city-dashboard-shared/pc-supervisor';
import {
  actionTone,
  cardsAtGate,
  cardsOnStep,
  conditionText,
  layoutSteps,
  parseRuleList,
  rulesForPhase,
  stepRuleLink,
} from './model';

const steps: WorkflowRuleStep[] = [
  { id: 'card', title: 'body', kind: 'scope', needs: ['ship'] },
  { id: 'build', title: 'Build', kind: 'task', metadata: { 'rules.phase': 'P1', 'rules.done': 'done' } },
  { id: 'loop', title: 'Check', kind: 'check', needs: ['build'], max_attempts: 3 },
  { id: 'a', title: 'A', kind: 'task', parent: 'loop' },
  { id: 'b', title: 'B', kind: 'task', parent: 'loop' },
  { id: 'fix', title: 'Fix', kind: 'task', parent: 'loop', needs: ['a', 'b'] },
  { id: 'ship', title: 'Ship', kind: 'task', needs: ['loop'], gate: { type: 'human', id: 'ok' }, condition: '{{fast}} == yes' },
  { id: 'cleanup', title: 'Cleanup', kind: 'cleanup', needs: ['card'], teardown: true },
];

describe('layoutSteps', () => {
  it('orders top-level steps by needs, drops scope bodies, puts teardown last', () => {
    const cols = layoutSteps(steps);
    expect(cols.map((c) => c.map((n) => n.step.id))).toEqual([['build'], ['loop'], ['ship'], ['cleanup']]);
  });

  it('lays out loop children as their own columns', () => {
    const loop = layoutSteps(steps)[1]![0]!;
    expect(loop.children.map((c) => c.map((s) => s.id))).toEqual([['a', 'b'], ['fix']]);
  });
});

describe('parseRuleList', () => {
  const raw = {
    schema: 'plasmacity.rules.v1',
    phases: ['P1'],
    groups: [
      { id: 'g-auto', label: 'auto', tone: 'auto' },
      { id: 'g-human', label: 'human', tone: 'human' },
      { id: 'g-bad', label: 'x', tone: 'red' },
    ],
    actions: [
      { id: 'go', name: 'Go', group: 'g-auto', go: 'next', limit: null },
      { id: 'ask', name: 'Ask', group: 'g-human', go: 'stop', human: true },
    ],
    rules: [
      { phase: 'P1', verdict: 'done', action: 'go', note: 'n' },
      { phase: 'P1', verdict: 'stuck', action: 'ask', common: true },
      { phase: 'P2', verdict: 'later', action: 'go' },
      { phase: '', verdict: 'dropped', action: 'go' },
    ],
    gates: [{ phase: 'P1', verdict: 'done', approve_text: 'OK', ask: 'please' }],
  };

  it('keeps valid rows, adds phases seen only in rules, maps tones without red/green', () => {
    const list = parseRuleList(raw)!;
    expect(list.rules).toHaveLength(3);
    expect(list.phases).toEqual(['P1', 'P2']);
    expect(list.groups.find((g) => g.id === 'g-bad')?.tone).toBe('muted');
    expect(actionTone(list, 'ask')).toBe('human');
    expect(actionTone(list, 'missing')).toBe('muted');
    expect(list.gates[0]?.approveText).toBe('OK');
  });

  it('filters common verdicts unless asked', () => {
    const list = parseRuleList(raw)!;
    expect(rulesForPhase(list, 'P1', false).map((r) => r.verdict)).toEqual(['done']);
    expect(rulesForPhase(list, 'P1', true).map((r) => r.verdict)).toEqual(['done', 'stuck']);
  });

  it('returns null for an empty or non-object payload', () => {
    expect(parseRuleList(undefined)).toBeNull();
    expect(parseRuleList([])).toBeNull();
  });
});

describe('card positions', () => {
  const cards = [
    { root: 'r1', title: 't1', status: 'in_progress', current: ['a'], steps: [] },
    { root: 'r2', title: 't2', status: 'in_progress', current: ['gate:ship'], steps: [], waiting: 'human' },
  ] as unknown as WorkflowCard[];

  it('separates step positions from gate waits', () => {
    expect(cardsOnStep(cards, 'a').map((c) => c.root)).toEqual(['r1']);
    expect(cardsAtGate(cards, 'ship').map((c) => c.root)).toEqual(['r2']);
    expect(cardsOnStep(cards, 'ship')).toEqual([]);
  });
});

describe('helpers', () => {
  it('reads rule links and conditions', () => {
    expect(stepRuleLink(steps[1]!)).toEqual({ phase: 'P1', verdict: 'done' });
    expect(stepRuleLink(steps[2]!)).toBeNull();
    expect(conditionText('{{fast}} == yes')).toBe('fast == yes');
  });
});
