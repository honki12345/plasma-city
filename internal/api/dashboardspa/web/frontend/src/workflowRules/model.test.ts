import { describe, expect, it } from 'vitest';
import { parseRuleList } from './model';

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
    expect(list.actions.find((a) => a.id === 'ask')?.human).toBe(true);
    expect(list.gates[0]?.approveText).toBe('OK');
  });

  it('returns null for an empty or non-object payload', () => {
    expect(parseRuleList(undefined)).toBeNull();
    expect(parseRuleList([])).toBeNull();
  });
});
