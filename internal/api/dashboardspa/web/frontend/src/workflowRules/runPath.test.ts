import { describe, expect, it } from 'vitest';
import { parseRuleList } from './model';
import { phaseStepIds, runRulePath } from './runPath';
import { CARD, RULES, STEPS } from './runPath.fixture';

const list = parseRuleList(RULES)!;

describe('phaseStepIds', () => {
  it('maps a phase to its check step (rules.flow, also a joined pair) and work steps, not helpers', () => {
    expect(phaseStepIds(STEPS, '구현')).toEqual(['implement', 'implement-work']);
    expect(phaseStepIds(STEPS, '검증')).toEqual(['vr-loop', 'verify']);
    expect(phaseStepIds(STEPS, '리뷰')).toEqual(['vr-loop', 'review']);
    expect(phaseStepIds(STEPS, '반영')).toEqual(['merge-hotfix', 'release']);
  });
});

describe('runRulePath', () => {
  const path = runRulePath(STEPS, list, CARD);
  const at = (phase: string) => path.find((p) => p.phase === phase)!;

  it('has one item per phase, in the rule list order', () => {
    expect(path.map((p) => p.phase)).toEqual([
      '접수',
      '조사',
      '기획',
      '구현',
      '검증',
      '리뷰',
      '반영',
    ]);
  });

  it('reads each phase status from the card', () => {
    expect(path.map((p) => p.status)).toEqual([
      'done',
      'skipped',
      'skipped',
      'done',
      'done',
      'current',
      'pending',
    ]);
  });

  it('takes the newest verdict this phase knows, with its rule row and where it sends the card', () => {
    expect(at('접수')).toMatchObject({ verdict: '신규', next: '구현' });
    expect(at('접수').rule?.note).toBe('중복 확인 후 조사 배정');
    expect(at('접수').goes).toEqual({ kind: 'label', text: '다음 단계' });
    // 검증 passed on its second attempt after a 테스트실패.
    expect(at('검증')).toMatchObject({ verdict: '전체통과', attempt: 2, next: '리뷰' });
    // The shared check carries a 리뷰 verdict; 리뷰 is the current phase.
    expect(at('리뷰')).toMatchObject({ verdict: '권고만', status: 'current', next: '' });
    expect(at('반영')).toMatchObject({ verdict: '', rule: null, goes: null });
  });

  it('shows a phase sent back by a failing verdict while its shared check is still open', () => {
    const back = runRulePath(STEPS, list, {
      ...CARD,
      steps: [
        ...(CARD.steps ?? []).filter((e) => e.step !== 'verify'),
        {
          step: 'verify',
          bead: 'v1',
          status: 'closed',
          verdict: '테스트실패',
          outcome: 'fail',
          attempt: 2,
          updated_at: '2026-12-17T07:30:57Z',
        },
      ],
    });
    expect(back.find((p) => p.phase === '검증')).toMatchObject({
      status: 'failed',
      verdict: '테스트실패',
      goes: { kind: 'label', text: '구현으로 돌아가 고친 뒤 다시' },
    });
  });

  it('reads jumps and stop destinations from the rule list', () => {
    const jumped = runRulePath(STEPS, list, {
      ...CARD,
      current: ['implement'],
      steps: [
        { step: 'intake', bead: 'a', status: 'closed', verdict: '신규', outcome: 'pass' },
        {
          step: 'investigate-work',
          bead: 'b',
          status: 'closed',
          verdict: '코드결함',
          outcome: 'pass',
        },
      ],
    });
    expect(jumped.find((p) => p.phase === '조사')).toMatchObject({
      verdict: '코드결함',
      goes: { kind: 'jump', phase: '구현' },
      next: '구현',
    });
    const asked = runRulePath(STEPS, list, {
      ...CARD,
      current: ['intake'],
      steps: [{ step: 'intake-work', bead: 'a', status: 'open', verdict: '입력부족' }],
    });
    expect(asked[0]).toMatchObject({ status: 'current', goes: { kind: 'ask' } });
    const dup = runRulePath(STEPS, list, {
      ...CARD,
      status: 'closed',
      current: [],
      steps: [
        { step: 'intake-work', bead: 'a', status: 'closed', verdict: '중복', outcome: 'pass' },
      ],
    });
    expect(dup[0]!.goes).toEqual({ kind: 'end' });
  });
});

describe('runRulePath current helper steps', () => {
  const steps = [
    ...STEPS,
    {
      id: 'fix',
      title: '고치기',
      kind: 'task',
      parent: 'vr-loop',
      metadata: { 'inbox.helper': 'fix' },
    },
  ];

  it('marks the loop phases current, with the helper, while the loop is on its fix step', () => {
    const path = runRulePath(steps, list, { ...CARD, current: ['fix'] });
    const now = path.filter((p) => p.status === 'current');
    expect(now.map((p) => p.phase)).toEqual(['검증', '리뷰']);
    expect(now.every((p) => p.helper === 'fix')).toBe(true);
  });

  it('marks the phase a side step serves', () => {
    const path = runRulePath(steps, list, { ...CARD, current: ['implement-side'] });
    expect(path.filter((p) => p.status === 'current').map((p) => p.phase)).toEqual(['구현']);
  });
});
