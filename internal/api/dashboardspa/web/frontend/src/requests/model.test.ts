import { describe, expect, it } from 'vitest';
import type {
  Bead,
  WorkflowBeadResponse,
  WorkflowCard,
  WorkflowCardStep,
  WorkflowRuleStep,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { buildWorkflowContext } from '../attention/beadsNeedingAttention';
import type { RuleList } from '../workflowRules/model';
import {
  buildPath,
  buildRequestBoard,
  classifyRequest,
  displayTitle,
  doneRequest,
  doneTodayIds,
  isRequestCard,
  kstClock,
  laneStrip,
  mailProgress,
  primaryMember,
  type RunInfo,
} from './model';

// 2026-12-17 20:00 KST
const NOW = Date.parse('2026-12-17T11:00:00Z');

function bead(partial: Partial<Bead> & { id: string }): Bead {
  return {
    title: partial.id,
    status: 'open',
    issue_type: 'task',
    created_at: '2026-12-17T09:10:00Z',
    ...partial,
  } as Bead;
}

// The rules pack's inbox-card steps (ids, kinds, parents, phase metadata), as GET /workflow-rules sends them.
const STEPS: WorkflowRuleStep[] = [
  { id: 'card', title: '카드 본체', kind: 'scope' },
  { id: 'intake', title: '접수', kind: 'check', metadata: { 'rules.flow': '접수' } },
  {
    id: 'intake-work',
    title: '접수(중복·이미 해결)',
    kind: 'task',
    parent: 'intake',
    target: 'inbox.intake',
    metadata: { 'rules.phase': '접수' },
  },
  { id: 'investigate', title: '조사', kind: 'check', metadata: { 'rules.flow': '조사' } },
  {
    id: 'investigate-work',
    title: '조사(재현·원인)',
    kind: 'task',
    parent: 'investigate',
    target: 'inbox.investigator',
    metadata: { 'rules.phase': '조사' },
  },
  { id: 'plan', title: '기획', kind: 'check', metadata: { 'rules.flow': '기획' } },
  {
    id: 'plan-work',
    title: '기획(대상·시안)',
    kind: 'task',
    parent: 'plan',
    target: 'inbox.planner',
    metadata: { 'rules.phase': '기획' },
  },
  { id: 'implement', title: '구현·PR 등록', kind: 'check', metadata: { 'rules.flow': '구현' } },
  {
    id: 'implement-work',
    title: '구현·PR 등록',
    kind: 'task',
    parent: 'implement',
    target: 'inbox.impl',
    metadata: { 'rules.phase': '구현' },
  },
  {
    id: 'vr-loop',
    title: '검증·리뷰 묶음',
    kind: 'check',
    metadata: { 'rules.flow': '검증·리뷰' },
  },
  {
    id: 'fix',
    title: '고치기(원 구현 담당 · 앞 회차 판정)',
    kind: 'task',
    parent: 'vr-loop',
    target: 'inbox.impl',
    metadata: { 'inbox.helper': 'fix' },
  },
  {
    id: 'vr-side',
    title: '조사 곁가지(검증·리뷰)',
    kind: 'task',
    parent: 'vr-loop',
    target: 'inbox.investigator',
    metadata: { 'inbox.helper': 'side' },
  },
  {
    id: 'verify',
    title: '검증',
    kind: 'task',
    parent: 'vr-loop',
    target: 'inbox.verifier',
    metadata: { 'rules.phase': '검증' },
  },
  {
    id: 'review',
    title: '리뷰',
    kind: 'task',
    parent: 'vr-loop',
    target: 'inbox.reviewer',
    metadata: { 'rules.phase': '리뷰' },
  },
  {
    id: 'merge-hotfix',
    title: '핫픽스 병합',
    kind: 'task',
    target: 'inbox.merger',
    metadata: { 'rules.phase': '반영' },
  },
  {
    id: 'release',
    title: '운영 배포 확인',
    kind: 'task',
    target: 'inbox.merger',
    metadata: { 'rules.phase': '반영' },
  },
  { id: 'prod-check', title: '운영 확인', kind: 'check', metadata: { 'rules.flow': '반영' } },
  {
    id: 'prod-check-work',
    title: '운영 확인',
    kind: 'task',
    parent: 'prod-check',
    target: 'inbox.merger',
    metadata: { 'rules.phase': '반영' },
  },
  {
    id: 'cleanup',
    title: '뒷정리',
    kind: 'cleanup',
    target: 'inbox.merger',
    metadata: { 'rules.phase': '반영' },
  },
] as WorkflowRuleStep[];

const RULES = {
  phases: ['접수', '조사', '기획', '구현', '검증', '리뷰', '반영'],
  rules: [
    { phase: '검증', verdict: '테스트실패', action: 'fix', note: '', common: false },
    { phase: '검증', verdict: '전체통과', action: 'review', note: '', common: false },
    { phase: '리뷰', verdict: '검토통과', action: 'goal', note: '', common: false },
  ],
} as unknown as RuleList;

function step(
  stepId: string,
  beadId: string,
  status: string,
  at: string,
  extra: Partial<WorkflowCardStep> = {},
): WorkflowCardStep {
  return { step: stepId, bead: beadId, status, updated_at: `2026-12-17T${at}Z`, ...extra };
}

function run(
  card: Partial<WorkflowCard> & { root: string; card: string },
  steps: WorkflowCardStep[],
): RunInfo {
  return {
    card: {
      status: 'in_progress',
      title: card.card,
      current: [],
      started_at: '2026-12-17T09:10:40Z',
      ...card,
      steps,
    } as WorkflowCard,
    steps: STEPS,
    rules: RULES,
  };
}

// ca-kb3h as it stood at 19:13 KST: three rounds of 검증·리뷰 (1 failed), waiting for the hotfix approval.
function kb3hRun(): RunInfo {
  return run({ root: 'ca-nx90', card: 'ca-kb3h' }, [
    step('card', 'ca-2qc7', 'open', '09:10:44'),
    step('cleanup', 'ca-aum8', 'open', '09:10:45'),
    step('prod-check', 'ca-b8em', 'open', '09:10:45'),
    step('release', 'ca-yz7u', 'open', '09:10:52'),
    step('prod-check-work', 'ca-9aii', 'open', '09:10:45', { attempt: 1 }),
    step('merge-hotfix', 'ca-vdwz', 'open', '10:13:17'),
    step('intake-work', 'ca-d0f6', 'closed', '09:35:26', {
      attempt: 1,
      verdict: '신규',
      outcome: 'pass',
    }),
    step('intake', 'ca-nguz', 'closed', '09:35:31', {
      attempt: 1,
      verdict: '신규',
      outcome: 'pass',
    }),
    step('plan-work', 'ca-0boy', 'closed', '09:35:48', { attempt: 1, outcome: 'skipped' }),
    step('investigate', 'ca-g02l', 'closed', '09:35:49', { attempt: 1, outcome: 'skipped' }),
    step('investigate-work', 'ca-rcji', 'closed', '09:35:49', { attempt: 1, outcome: 'skipped' }),
    step('plan', 'ca-u1kd', 'closed', '09:35:50', { attempt: 1, outcome: 'skipped' }),
    step('implement-work', 'ca-wgrv', 'closed', '09:39:00', {
      attempt: 1,
      verdict: 'PR등록',
      outcome: 'pass',
    }),
    step('implement', 'ca-fao7', 'closed', '09:40:43', {
      attempt: 1,
      verdict: 'PR등록',
      outcome: 'pass',
    }),
    step('review', 'ca-560e', 'closed', '09:43:28', {
      attempt: 1,
      verdict: '검토통과',
      outcome: 'pass',
    }),
    step('verify', 'ca-txhf', 'closed', '09:43:46', {
      attempt: 1,
      verdict: '테스트실패',
      outcome: 'pass',
    }),
    step('vr-side', 'ca-iplo', 'closed', '09:44:36', {
      attempt: 1,
      verdict: 'skip',
      outcome: 'pass',
    }),
    step('fix', 'ca-7ktk', 'closed', '09:45:19', {
      attempt: 1,
      verdict: '코드작성',
      outcome: 'pass',
    }),
    step('vr-loop', 'ca-1pul', 'closed', '09:45:25', {
      attempt: 1,
      verdict: '테스트실패',
      outcome: 'pass',
    }),
    step('review', 'ca-tkiw', 'closed', '09:47:12', {
      attempt: 2,
      verdict: '검토통과',
      outcome: 'pass',
    }),
    step('verify', 'ca-mn1u', 'closed', '09:47:47', {
      attempt: 2,
      verdict: '전체통과',
      outcome: 'pass',
    }),
    step('fix', 'ca-69m0', 'closed', '09:49:26', { attempt: 2, verdict: 'skip', outcome: 'pass' }),
    step('verify', 'ca-8ezv', 'closed', '09:51:05', {
      attempt: 3,
      verdict: '전체통과',
      outcome: 'pass',
    }),
    step('review', 'ca-8c53', 'closed', '09:51:23', {
      attempt: 3,
      verdict: '검토통과',
      outcome: 'pass',
    }),
    step('vr-loop', 'ca-nv9q', 'closed', '09:53:00', { verdict: 'skip', outcome: 'pass' }),
  ]);
}

const KB3H = bead({
  id: 'ca-kb3h',
  status: 'in_progress',
  title: 'https://calabii.slack.com/archives/C0ABV77LNDN/p17974707997…',
  description:
    '훈기님이 입구 창에서 직접 넣은 요청\n\nhttps://calabii.slack.com/archives/C0ABV77LNDN/p1797470799738809 이거 해결해줘',
  created_at: '2026-12-17T09:10:36Z',
  metadata: {
    'inbox.workflow': 'ca-nx90',
    'intake.source': '입구창',
    'evidence.pr': 'https://github.com/calabii/stretta-web/pull/681',
  },
});
const VDWZ = bead({
  id: 'ca-vdwz',
  title: '핫픽스 병합',
  updated_at: '2026-12-17T10:13:17Z',
  metadata: {
    'pc.root_bead_id': 'ca-nx90',
    'pc.step_ref': 'inbox-card.merge-hotfix',
    'inbox.asked': '핫픽스승인',
    'inbox.asked_mail': 'ca-wisp-ed77y',
  },
});
const MAIL = bead({
  id: 'ca-wisp-ed77y',
  issue_type: 'message',
  title: '핫픽스승인: ca-vdwz stretta-web PR #681',
  created_at: '2026-12-17T09:54:00Z',
});

describe('request cards', () => {
  it('is a card a person filed — not a step card, a workflow root or a child card', () => {
    expect(isRequestCard(KB3H)).toBe(true);
    expect(isRequestCard(VDWZ)).toBe(false);
    expect(isRequestCard(bead({ id: 'ca-nx90', metadata: { 'pc.kind': 'workflow' } }))).toBe(false);
    expect(
      isRequestCard(
        bead({ id: 'ca-wuy.1', parent: 'ca-wuy', metadata: { 'inbox.workflow': 'x' } }),
      ),
    ).toBe(false);
    expect(isRequestCard(bead({ id: 'ca-zz', title: '손으로 만든 카드' }))).toBe(false);
  });

  it('shortens a title that is only a link', () => {
    expect(displayTitle(KB3H.title, KB3H.description)).toBe('Slack 글 · 이거 해결해줘');
    expect(displayTitle('https://stretta-hq.slack.com/files/U0AJ1…')).toBe('Slack 글 · …');
    expect(displayTitle('ERP 페이지 탭 줄 여백 줄이기')).toBe('ERP 페이지 탭 줄 여백 줄이기');
  });

  it('reads times in KST', () => {
    expect(kstClock('2026-12-17T09:35:26Z')).toBe('18:35');
  });
});

describe('classifyRequest', () => {
  const ctx = (beads: Bead[]) => buildWorkflowContext(beads, true);

  it('blocked on me: a step asked for an approval and the mail is unanswered', () => {
    const view = classifyRequest(KB3H, {
      context: ctx([KB3H, VDWZ, MAIL]),
      sessions: [],
      nowMs: NOW,
      runs: [kb3hRun()],
    });
    expect(view.group).toBe('blocked');
    expect(view.mark).toBe('me');
    expect(view.lead).toBe('승인 기다림');
    expect(view.why).toContain('핫픽스 병합 — stretta-web PR #681');
    expect(view.why).toContain('째');
    expect(view.mailId).toBe('ca-wisp-ed77y');
    expect(view.strip).toEqual(['done', 'skip', 'skip', 'done', 'done', 'wait', 'todo']);
    expect(view.title).toBe('Slack 글 · 이거 해결해줘');
  });

  it('blocked on me: a decision mail on the request outranks "run ended, card open"', () => {
    const request = bead({
      id: 'ca-3suu',
      status: 'in_progress',
      updated_at: '2026-12-17T08:00:00Z',
      metadata: {
        'inbox.workflow': 'ca-xu5p',
        'intake.source': '입구창',
        'inbox.decision': '한도초과',
        'inbox.decision_mail': 'ca-wisp-tdxiv',
      },
    });
    const mail = bead({
      id: 'ca-wisp-tdxiv',
      issue_type: 'message',
      title: '[결정] 한도초과: ca-3suu',
    });
    const failed = run({ root: 'ca-xu5p', card: 'ca-3suu', status: 'closed', outcome: 'fail' }, [
      step('intake-work', 'a1', 'closed', '08:00:00', {
        attempt: 1,
        verdict: '신규',
        outcome: 'pass',
      }),
      step('implement-work', 'a2', 'closed', '08:10:00', {
        attempt: 1,
        verdict: 'PR등록',
        outcome: 'pass',
      }),
      step('verify', 'a3', 'closed', '08:20:00', {
        attempt: 3,
        verdict: '테스트실패',
        outcome: 'fail',
      }),
      step('vr-loop', 'a4', 'closed', '08:21:00', { outcome: 'fail' }),
      step('merge-hotfix', 'a5', 'closed', '08:21:00', { outcome: 'skipped' }),
    ]);
    const view = classifyRequest(request, {
      context: ctx([request, mail]),
      sessions: [],
      nowMs: NOW,
      runs: [failed],
    });
    expect(view.mark).toBe('me');
    expect(view.lead).toBe('결정 기다림');
    expect(view.why).toContain('반복 한도 넘음');
    expect(view.strip[4]).toBe('wait');
  });

  it('a request re-run on a new workflow is read through the open run, not the stale inbox.workflow', () => {
    const request = bead({
      id: 'ca-69ws',
      status: 'in_progress',
      metadata: { 'inbox.workflow': 'ca-q3on', 'intake.source': '입구창', 'pc.waiting_on': '훈기' },
    });
    const merge = bead({
      id: 'ca-zc00a',
      title: '핫픽스 병합',
      metadata: { 'pc.root_bead_id': 'ca-bruf', 'inbox.gate': 'ca-j6sdj' },
    });
    const gate = bead({
      id: 'ca-j6sdj',
      issue_type: 'gate',
      created_at: '2026-12-17T10:50:00Z',
      metadata: {
        'wait.kind': 'mail',
        'wait.target': 'ca-wisp-vnyc2',
        'wait.verdict': '핫픽스승인',
      },
    });
    const mail = bead({
      id: 'ca-wisp-vnyc2',
      issue_type: 'message',
      title: '[결정] 핫픽스승인: ca-zc00a',
    });
    const old = run(
      {
        root: 'ca-q3on',
        card: 'ca-69ws',
        status: 'closed',
        outcome: 'fail',
        started_at: '2026-12-17T08:00:00Z',
      },
      [step('vr-loop', 'h1', 'closed', '08:21:00', { outcome: 'fail' })],
    );
    const now = run({ root: 'ca-bruf', card: 'ca-69ws', started_at: '2026-12-17T10:38:00Z' }, [
      step('intake-work', 'h2', 'closed', '10:39:00', {
        attempt: 1,
        verdict: '신규',
        outcome: 'pass',
      }),
      step('verify', 'h3', 'closed', '10:45:00', {
        attempt: 1,
        verdict: '전체통과',
        outcome: 'pass',
      }),
      step('merge-hotfix', 'ca-zc00a', 'open', '10:50:00'),
    ]);
    const view = classifyRequest(request, {
      context: ctx([request, merge, gate, mail]),
      sessions: [],
      nowMs: NOW,
      runs: [old, now],
    });
    expect(view.mark).toBe('me');
    expect(view.lead).toBe('승인 기다림');
    expect(view.waitStepId).toBe('ca-zc00a');
    expect(view.strip[5]).toBe('wait');
  });

  it('system problem: the run failed and nobody is asked', () => {
    const request = bead({
      id: 'ca-69ws',
      status: 'in_progress',
      metadata: { 'inbox.workflow': 'ca-q3on', 'intake.source': '입구창' },
    });
    const failed = run({ root: 'ca-q3on', card: 'ca-69ws', status: 'closed', outcome: 'fail' }, [
      step('intake-work', 'b1', 'closed', '08:00:00', {
        attempt: 1,
        verdict: '신규',
        outcome: 'pass',
      }),
      step('verify', 'b2', 'closed', '08:20:00', {
        attempt: 1,
        verdict: '전체통과',
        outcome: 'pass',
      }),
      step('vr-loop', 'b3', 'closed', '08:21:00', { attempt: 3, verdict: '신규', outcome: 'fail' }),
      step('merge-hotfix', 'b4', 'closed', '08:21:00', { outcome: 'skipped' }),
    ]);
    const view = classifyRequest(request, {
      context: ctx([request]),
      sessions: [],
      nowMs: NOW,
      runs: [failed],
    });
    expect(view.group).toBe('blocked');
    expect(view.mark).toBe('system');
    expect(view.lead).toBe('시스템 문제');
    expect(view.why).toContain('검증·리뷰에서 순서표가 실패로 끝남');
    expect(view.why).toContain('내가 할 일 없음');
    expect(view.strip[4]).toBe('fail');
  });

  it('system problem: the step worker is gone', () => {
    const request = bead({
      id: 'ca-q1',
      status: 'in_progress',
      metadata: { 'inbox.workflow': 'ca-r1', 'intake.source': '입구창' },
    });
    const verify = bead({
      id: 'ca-s1',
      status: 'in_progress',
      assignee: 'ca-wisp-gone',
      updated_at: '2026-12-17T10:30:00Z',
      metadata: { 'pc.root_bead_id': 'ca-r1' },
    });
    const view = classifyRequest(request, {
      context: ctx([request, verify]),
      sessions: [],
      nowMs: NOW,
      runs: [
        run({ root: 'ca-r1', card: 'ca-q1' }, [
          step('intake-work', 'c1', 'closed', '10:00:00', {
            attempt: 1,
            verdict: '신규',
            outcome: 'pass',
          }),
          step('verify', 'ca-s1', 'in_progress', '10:30:00', { attempt: 1 }),
        ]),
      ],
    });
    expect(view.mark).toBe('system');
    expect(view.why).toContain('세션');
  });

  it('moving: a live worker is on a step', () => {
    const request = bead({
      id: 'ca-q2',
      status: 'in_progress',
      metadata: { 'inbox.workflow': 'ca-r2', 'intake.source': '입구창' },
    });
    const verify = bead({
      id: 'ca-s2',
      status: 'in_progress',
      assignee: 'ca-wisp-live',
      metadata: { 'pc.root_bead_id': 'ca-r2' },
    });
    const view = classifyRequest(request, {
      context: ctx([request, verify]),
      sessions: [
        {
          id: 'x',
          session_name: 'ca-wisp-live',
          state: 'active',
          last_active: '2026-12-17T10:58:00Z',
        },
      ],
      nowMs: NOW,
      runs: [
        run({ root: 'ca-r2', card: 'ca-q2' }, [
          step('intake-work', 'd1', 'closed', '10:00:00', {
            attempt: 1,
            verdict: '신규',
            outcome: 'pass',
          }),
          step('implement-work', 'd2', 'closed', '10:20:00', {
            attempt: 1,
            verdict: 'PR등록',
            outcome: 'pass',
          }),
          step('verify', 'ca-s2', 'in_progress', '10:30:00', { attempt: 1 }),
          step('merge-hotfix', 'd3', 'open', '10:00:00'),
        ]),
      ],
    });
    expect(view.group).toBe('moving');
    expect(view.lead).toBe('');
    expect(view.why).toBe('검증·리뷰 하는 중');
    expect(view.strip).toEqual(['done', 'todo', 'todo', 'done', 'now', 'todo', 'todo']);
  });

  it('moving: waiting on a PR merge is an automatic wait, not my turn', () => {
    const request = bead({
      id: 'ca-q3',
      status: 'in_progress',
      metadata: { 'inbox.workflow': 'ca-r3', 'intake.source': '입구창' },
    });
    const gate = bead({
      id: 'ca-g3',
      issue_type: 'gate',
      metadata: { 'wait.kind': 'pr', 'wait.target': 'https://github.com/o/r/pull/12' },
    });
    const merge = bead({
      id: 'ca-s3',
      metadata: { 'pc.root_bead_id': 'ca-r3' },
      dependencies: [{ issue_id: 'ca-s3', depends_on_id: 'ca-g3', type: 'blocks' }],
    } as unknown as Partial<Bead> & { id: string });
    const view = classifyRequest(request, {
      context: ctx([request, gate, merge]),
      sessions: [],
      nowMs: NOW,
      runs: [
        run({ root: 'ca-r3', card: 'ca-q3' }, [step('merge-hotfix', 'ca-s3', 'open', '10:00:00')]),
      ],
    });
    expect(view.group).toBe('moving');
    expect(view.lead).toBe('자동 대기');
    expect(view.why).toContain('PR o/r#12 병합 기다림');
  });

  it('done: a request closed today, read as a duplicate when the intake said so', () => {
    const closed = run(
      {
        root: 'ca-rvm6',
        card: 'ca-d0ey',
        status: 'closed',
        outcome: 'skipped',
        updated_at: '2026-12-17T12:56:26Z',
      },
      [
        step('intake-work', 'e1', 'closed', '12:55:35', {
          attempt: 1,
          verdict: '신규',
          outcome: 'skipped',
        }),
      ],
    );
    const context = ctx([KB3H]);
    const ids = doneTodayIds(
      [closed, kb3hRun()],
      new Set(['ca-kb3h']),
      context,
      Date.parse('2026-12-17T13:00:00Z'),
    );
    expect(ids).toEqual(['ca-d0ey']);
    const view = doneRequest(
      'ca-d0ey',
      [closed],
      bead({
        id: 'ca-d0ey',
        status: 'closed',
        metadata: { 'inbox.judgement': '중복', 'inbox.link': 'ca-3suu' },
      }),
    );
    expect(view.group).toBe('done');
    expect(view.mark).toBe('dup');
    expect(view.why).toBe('중복으로 끝남 → 같은 요청 ca-3suu로 합침 · 21:56');
    // An open set that is not whole cannot say a card closed.
    expect(doneTodayIds([closed], new Set(), buildWorkflowContext([], false), NOW)).toEqual([]);
  });

  it('counts the summary line', () => {
    const board = buildRequestBoard(
      [KB3H],
      { context: ctx([KB3H, VDWZ, MAIL]), sessions: [], nowMs: NOW, runs: [kb3hRun()] },
      ['ca-d0ey'],
      new Map(),
    );
    expect(board.counts).toEqual({ open: 1, blocked: 1, mine: 1, system: 0, doneToday: 1 });
  });
});

describe('laneStrip', () => {
  it('a finished request that skipped the middle lanes', () => {
    const done = run({ root: 'r', card: 'ca-4wny', status: 'closed', outcome: 'pass' }, [
      step('intake-work', 'f1', 'closed', '12:42:00', {
        attempt: 1,
        verdict: '신규',
        outcome: 'pass',
      }),
      step('investigate-work', 'f2', 'closed', '12:42:00', { outcome: 'skipped' }),
      step('plan-work', 'f3', 'closed', '12:42:00', { outcome: 'skipped' }),
      step('implement-work', 'f4', 'closed', '12:42:00', { outcome: 'skipped' }),
      step('verify', 'f5', 'closed', '12:42:00', { outcome: 'skipped' }),
      step('merge-hotfix', 'f6', 'closed', '12:42:00', { outcome: 'skipped' }),
      step('cleanup', 'f7', 'closed', '12:49:00', { verdict: '정리완료', outcome: 'pass' }),
    ]);
    expect(laneStrip(done)).toEqual(['done', 'skip', 'skip', 'skip', 'skip', 'skip', 'done']);
  });
});

describe('buildPath (지나온 길)', () => {
  const snapshot = new Map<string, WorkflowBeadResponse>(
    [
      {
        id: 'ca-d0f6',
        metadata: {
          'pc.claimed_at': '2026-12-17T09:11:18Z',
          'inbox.note': '어디까지 굵게 할지 확인함',
          'inbox.asked': '입력부족',
        },
      },
      {
        id: 'ca-txhf',
        metadata: {
          'inbox.note': '이모지 별표가 지워짐',
          'evidence.pr': 'https://github.com/calabii/stretta-web/pull/681',
          'evidence.repro': '/tmp/vf/zz-verify-probe.test.ts',
        },
      },
      {
        id: 'ca-wgrv',
        metadata: {
          'pc.claimed_at': '2026-12-17T09:37:10Z',
          'evidence.pr': 'https://github.com/calabii/stretta-web/pull/681',
        },
      },
      { id: 'ca-vdwz', metadata: { 'pc.claimed_at': '2026-12-17T09:53:46Z' } },
    ].map((b) => [
      b.id,
      { kind: 'task', status: 'completed', title: b.id, ...b } as WorkflowBeadResponse,
    ]),
  );

  const path = () =>
    buildPath({
      request: KB3H,
      requestId: 'ca-kb3h',
      runs: [kb3hRun()],
      beads: snapshot,
      view: {
        waitStepId: 'ca-vdwz',
        waitKind: 'approve',
        mailId: 'ca-wisp-ed77y',
        mark: 'me',
        lead: '승인 기다림',
      },
    });

  it('time order, skipped lanes folded, quiet helpers and engine cards left out', () => {
    const items = path();
    expect(items.map((i) => i.name)).toEqual([
      '요청 들어옴',
      '접수',
      '조사 · 기획 건너뜀',
      '구현',
      '검증·리뷰 1회차',
      '고치기',
      '검증·리뷰 2·3회차',
      '핫픽스 병합',
      '남음: 운영 배포 확인 → 운영 확인 → 정리',
    ]);
    expect(items.map((i) => i.dot)).toEqual([
      'done',
      'done',
      'skip',
      'done',
      'fail',
      'done',
      'done',
      'wait',
      'todo',
    ]);
    expect(items.map((i) => kstClock(i.at))).toEqual([
      '18:10',
      '18:35',
      '',
      '18:39',
      '18:43',
      '18:45',
      '18:51',
      '18:53',
      '',
    ]);
  });

  it('says who and how long, and the result in plain words', () => {
    const items = path();
    expect(items[0]?.text).toBe('「(Slack 글 링크) 이거 해결해줘」');
    expect(items[1]?.sub).toBe('접수 담당 · 24분');
    expect(items[1]?.text).toBe(
      '새 일로 받음 · 한 번 물어봄(입력부족) — 어디까지 굵게 할지 확인함',
    );
    expect(items[3]?.text).toBe('stretta-web PR #681 올림');
    expect(items[4]?.text).toBe('리뷰 통과 · 검증 시험 실패 — 이모지 별표가 지워짐');
    expect(items[6]?.sub).toBe('통과');
    expect(items[7]?.textLead).toBe('승인 기다림');
    expect(items[7]?.mailId).toBe('ca-wisp-ed77y');
  });

  it('a round opens on its failing record; a merged round on its latest verify', () => {
    const items = path();
    expect(primaryMember(items[4] as never)?.entry.bead).toBe('ca-txhf');
    expect(primaryMember(items[6] as never)?.entry.bead).toBe('ca-8ezv');
    expect(items[6]?.members.map((m) => m.entry.attempt)).toEqual([2, 2, 3, 3]);
  });

  it('a second run and a failed run read as their own lines', () => {
    const first = run(
      {
        root: 'ca-wpt',
        card: 'ca-wuy',
        status: 'closed',
        outcome: 'pass',
        started_at: '2026-12-17T05:44:15Z',
      },
      [
        step('intake-work', 'g1', 'closed', '05:50:00', {
          attempt: 1,
          verdict: '신규',
          outcome: 'pass',
        }),
      ],
    );
    const child = run(
      {
        root: 'ca-8ziw',
        card: 'ca-wuy.1',
        status: 'closed',
        outcome: 'fail',
        started_at: '2026-12-17T05:51:47Z',
        updated_at: '2026-12-17T08:44:52Z',
      },
      [
        step('verify', 'g2', 'closed', '07:30:22', {
          attempt: 1,
          verdict: 'CI신규실패',
          outcome: 'fail',
        }),
        step('vr-loop', 'g3', 'closed', '08:43:41', { outcome: 'fail' }),
      ],
    );
    const items = buildPath({
      request: undefined,
      requestId: 'ca-wuy',
      runs: [first, child],
      beads: new Map(),
    });
    expect(items.map((i) => i.name)).toEqual([
      '요청 들어옴',
      '접수',
      '하위 카드 ca-wuy.1로 이어짐',
      '검증·리뷰 1회차',
      '순서표가 실패로 끝남',
    ]);
    expect(items[3]?.dot).toBe('fail');
    expect(items[4]?.text).toBe('검증·리뷰에서 순서표가 실패로 끝남');
  });
});

describe('mailProgress (메일 상세 「진행 단계」)', () => {
  it('reads the run a step card in the subject belongs to: 2+ rounds carry the count', () => {
    const progress = mailProgress(['ca-vdwz'], [kb3hRun()]);
    expect(progress?.requestId).toBe('ca-kb3h');
    expect(progress?.dots.map((d) => d.state)).toEqual([
      'done',
      'skip',
      'skip',
      'done',
      'done',
      'now',
      'todo',
    ]);
    expect(progress?.dots[4]).toMatchObject({ name: '검증·리뷰', rounds: 3, note: '3회차 통과' });
    expect(progress?.dots[3]?.rounds).toBeUndefined();
  });

  it('finds the run by the request card and by a child card', () => {
    expect(mailProgress(['ca-kb3h'], [kb3hRun()])?.requestId).toBe('ca-kb3h');
    const child = run({ root: 'ca-8ziw', card: 'ca-wuy.1' }, [
      step('intake-work', 'b1', 'closed', '08:00:00', { attempt: 1, outcome: 'pass' }),
    ]);
    expect(mailProgress(['ca-wuy.1'], [child])?.requestId).toBe('ca-wuy');
  });

  it('marks where a run stopped as now, with the rounds and 멈춤', () => {
    const failed = run({ root: 'ca-8ziw', card: 'ca-wuy.1', status: 'closed', outcome: 'fail' }, [
      step('intake-work', 'b1', 'closed', '08:00:00', { attempt: 1, outcome: 'pass' }),
      step('implement-work', 'b2', 'closed', '08:10:00', { attempt: 1, outcome: 'pass' }),
      step('verify', 'b3', 'closed', '08:20:00', { attempt: 3, outcome: 'fail' }),
      step('vr-loop', 'b4', 'closed', '08:21:00', { outcome: 'fail' }),
    ]);
    const dots = mailProgress(['ca-wuy.1'], [failed])?.dots ?? [];
    expect(dots[4]).toMatchObject({ state: 'now', stopped: true, rounds: 3, note: '3회차·멈춤' });
  });

  it('is null when no id in the mail belongs to a run', () => {
    expect(mailProgress(['ca-zzzz', 'ca-wisp-ed77y'], [kb3hRun()])).toBeNull();
    expect(mailProgress([], [kb3hRun()])).toBeNull();
  });
});
