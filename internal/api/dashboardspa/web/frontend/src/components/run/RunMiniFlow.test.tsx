import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PhasePathItem, PhaseStatus } from '../../workflowRules/runPath';
import { RUN_RULES } from '../../lib/ko/runs';
import { RunMiniFlow } from './RunMiniFlow';
import { currentStepIds } from '../../workflowRules/runPath';

function step(phase: string, status: PhaseStatus, extra: Partial<PhasePathItem> = {}): PhasePathItem {
  return {
    phase,
    status,
    verdict: '',
    attempt: null,
    rule: null,
    action: null,
    goes: null,
    next: '',
    ...extra,
  };
}

const PATH: PhasePathItem[] = [
  step('접수', 'done', { verdict: '신규', next: '구현' }),
  step('조사', 'skipped'),
  step('구현', 'done', { verdict: '코드작성', attempt: 3, next: '검증' }),
  step('검증', 'current', { verdict: 'CI신규실패', attempt: 3 }),
  step('리뷰', 'failed', { verdict: '수정필수' }),
  step('반영', 'pending'),
];

describe('RunMiniFlow', () => {
  afterEach(cleanup);

  it('draws one point per phase in order, marking the current one', () => {
    render(<RunMiniFlow path={PATH} label="탭 줄 여백" />);
    const list = screen.getByRole('list', { name: RUN_RULES.miniAria('탭 줄 여백') });
    const items = [...list.querySelectorAll('li')];
    expect(items.map((li) => li.dataset.phase)).toEqual(['접수', '조사', '구현', '검증', '리뷰', '반영']);
    expect(items.map((li) => li.dataset.status)).toEqual([
      'done',
      'skipped',
      'done',
      'current',
      'failed',
      'pending',
    ]);
    expect(items[3]?.getAttribute('aria-current')).toBe('step');
  });

  it('joins reached phases with a solid line and the rest with a dotted line', () => {
    const { container } = render(<RunMiniFlow path={PATH} label="x" />);
    const lines = [...container.querySelectorAll('li span.flex-1')];
    // 접수→조사, 조사→구현, 구현→검증, 검증→리뷰: reached (solid); 리뷰→반영: not yet (dotted)
    expect(lines.map((l) => (l.className.includes('border-solid') ? 'solid' : 'dotted'))).toEqual([
      'solid',
      'solid',
      'solid',
      'solid',
      'dotted',
    ]);
  });

  it('shows rounds, the verdict on hover and a one-line "now"', () => {
    render(<RunMiniFlow path={PATH} label="x" />);
    expect(screen.getByText('구현 ×3')).toBeTruthy();
    const verify = screen.getByText('검증 ×3').closest('li');
    expect(verify?.getAttribute('title')).toContain('CI신규실패');
    expect(screen.getByText(RUN_RULES.miniNow('검증', 'CI신규실패'))).toBeTruthy();
  });

  it('draws nothing without a path', () => {
    const { container } = render(<RunMiniFlow path={[]} label="x" />);
    expect(container.innerHTML).toBe('');
  });

  it('reads a helper or nested current step as the phase step it serves', () => {
    expect(currentStepIds('implement-side')).toEqual(['implement-side', 'implement']);
    expect(currentStepIds('gate:vr-loop.iteration.3.fix')).toEqual([
      'vr-loop.iteration.3.fix',
      'vr-loop.iteration.3',
      'vr-loop.iteration',
      'vr-loop',
    ]);
  });

  it('says the implementer is fixing when the loop is on its fix step', () => {
    const path = [
      step('구현', 'done'),
      step('검증', 'current', { helper: 'fix', verdict: '테스트실패' }),
      step('리뷰', 'current', { helper: 'fix', verdict: '수정필수' }),
      step('반영', 'pending'),
    ];
    render(<RunMiniFlow path={path} label="x" />);
    expect(screen.getByText(RUN_RULES.miniNow('검증·리뷰', '검증 테스트실패, 리뷰 수정필수', RUN_RULES.miniHelper.fix))).toBeTruthy();
  });
});
