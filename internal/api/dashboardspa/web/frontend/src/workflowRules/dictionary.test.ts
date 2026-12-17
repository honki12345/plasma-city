import { describe, expect, it } from 'vitest';
import { verdictDictionary } from './dictionary';
import { parseRuleList } from './model';

const list = parseRuleList({
  phases: ['접수', '조사', '구현'],
  groups: [
    { id: '자동 진행', label: '자동 진행', tone: 'auto' },
    { id: '사람 판단', label: '사람 판단', tone: 'human' },
    { id: '대기', label: '대기', tone: 'muted' },
  ],
  actions: [
    { id: 'assign', name: '담당 배정', group: '자동 진행', go: 'next', go_label: '다음 단계' },
    {
      id: 'ask',
      name: '사람 확인',
      group: '사람 판단',
      human: true,
      note: '규칙이 사람 판단으로 정한 경우.',
    },
    { id: 'wait', name: '대기', group: '대기' },
    { id: 'lonely', name: '쓰는 판정 없음', group: '대기' },
  ],
  rules: [
    { phase: '조사', verdict: '재현권한', action: 'ask', note: '권한 요청' },
    { phase: '접수', verdict: '신규', action: 'assign', note: '배정' },
    { phase: '접수', verdict: '입력부족', action: 'ask', note: '물을 내용 정리' },
    { phase: '접수', verdict: '시간초과', action: 'wait', note: '기다림', common: true },
    { phase: '조사', verdict: '시간초과', action: 'wait', note: '기다림', common: true },
    { phase: '구현', verdict: '새판정', action: 'mystery', note: '행동 표에 없음' },
  ],
})!;

describe('verdictDictionary', () => {
  const groups = verdictDictionary(list);

  it('groups verdicts by their action group, in the rule list order, dropping empty actions', () => {
    expect(groups.map((g) => g.label)).toEqual(['자동 진행', '사람 판단', '대기', '']);
    expect(groups[2]!.actions.map((a) => a.id)).toEqual(['wait']);
  });

  it('keeps the action and its note as the rule list wrote them; phase lines in phase order', () => {
    const ask = groups[1]!.actions[0]!;
    expect(ask.action?.note).toBe('규칙이 사람 판단으로 정한 경우.');
    expect(ask.action?.human).toBe(true);
    expect(ask.rows.map((r) => [r.verdict, r.phase])).toEqual([
      ['입력부족', '접수'],
      ['재현권한', '조사'],
    ]);
  });

  it('lists a common verdict once, with no phase', () => {
    expect(groups[2]!.actions[0]!.rows).toEqual([
      { verdict: '시간초과', phase: '', note: '기다림' },
    ]);
  });

  it('still shows a verdict whose action is missing from the action table', () => {
    expect(groups[3]!.actions[0]).toMatchObject({ id: 'mystery', action: null });
  });
});
