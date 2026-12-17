// A small formula + rule list shaped like the inbox-card pack's GET
// /workflow-rules answer, for runPath / RunRulesFlow tests.

import type {
  WorkflowCard,
  WorkflowRuleStep,
  WorkflowRulesFormula,
} from 'gas-city-dashboard-shared/pc-supervisor';

const check = (id: string, flow: string, needs: string[] = []): WorkflowRuleStep => ({
  id,
  title: flow,
  kind: 'check',
  needs,
  metadata: { 'rules.flow': flow },
});
const work = (
  id: string,
  parent: string | undefined,
  phase: string,
  done: string,
): WorkflowRuleStep => ({
  id,
  title: phase,
  kind: 'task',
  ...(parent ? { parent } : {}),
  metadata: { 'rules.phase': phase, 'rules.done': done },
});

export const STEPS: WorkflowRuleStep[] = [
  check('intake', '접수'),
  work('intake-work', 'intake', '접수', '신규'),
  check('investigate', '조사', ['intake']),
  work('investigate-work', 'investigate', '조사', '결론확인'),
  check('plan', '기획', ['investigate']),
  work('plan-work', 'plan', '기획', '범위확정'),
  check('implement', '구현', ['plan']),
  work('implement-work', 'implement', '구현', 'PR등록'),
  {
    id: 'implement-side',
    title: '곁가지',
    kind: 'task',
    parent: 'implement',
    metadata: { 'inbox.helper': 'side' },
  },
  check('vr-loop', '검증·리뷰', ['implement']),
  work('verify', 'vr-loop', '검증', '전체통과'),
  work('review', 'vr-loop', '리뷰', '검토통과'),
  work('merge-hotfix', undefined, '반영', '핫픽스병합'),
  work('release', undefined, '반영', '운영배포'),
];

export const RULES = {
  schema: 'plasmacity.rules.v1',
  title: '인박스 라우팅 규칙표',
  source: '/pack/rules/rules.toml',
  phases: ['접수', '조사', '기획', '구현', '검증', '리뷰', '반영'],
  groups: [
    { id: '자동 진행', label: '자동 진행', tone: 'auto' },
    { id: '훈기님 판단', label: '훈기님 판단', tone: 'human' },
  ],
  actions: [
    { id: 'assign', name: '담당 배정', group: '자동 진행', go: 'next', go_label: '다음 단계' },
    { id: 'implement', name: '구현', group: '자동 진행', go: 'next', go_label: '다음 단계' },
    { id: 'review', name: '리뷰', group: '자동 진행', go: 'next', go_label: '다음 단계' },
    { id: 'verify', name: '검증', group: '자동 진행', go: 'next', go_label: '다음 단계' },
    {
      id: 'fix',
      name: '고치기',
      group: '자동 진행',
      go: 'fix',
      go_label: '구현으로 돌아가 고친 뒤 다시',
    },
    { id: 'ask', name: '사람 확인', group: '훈기님 판단', go: 'stop', go_label: '멈춤' },
    { id: 'link', name: '기존 카드 연결', group: '자동 진행', go: 'stop', go_label: '멈춤' },
  ],
  rules: [
    { phase: '접수', verdict: '신규', action: 'assign', note: '중복 확인 후 조사 배정' },
    { phase: '접수', verdict: '중복', action: 'link', note: '기존 업무에 연결' },
    { phase: '접수', verdict: '입력부족', action: 'ask', note: '훈기님께 물을 내용을 정리' },
    { phase: '조사', verdict: '코드결함', action: 'implement', note: '구현 단계로 넘김' },
    { phase: '구현', verdict: 'PR등록', action: 'verify', note: '검증과 리뷰를 함께' },
    { phase: '검증', verdict: '전체통과', action: 'goal', note: '목표 대조' },
    { phase: '검증', verdict: '테스트실패', action: 'fix', note: '원 담당이 고침' },
    { phase: '리뷰', verdict: '권고만', action: 'review', note: '권고는 기록만' },
  ],
  jump: { 코드결함: '구현' },
  stop_dest: { ask: 'human', link: 'end' },
  stop_judgement: { 중복: 'end' },
};

/** Started at 구현 (접수 then 조사·기획 skipped), PR 등록, 검증 passed, 리뷰 on attempt 2. */
export const CARD: WorkflowCard = {
  root: 'ca-root',
  card: 'ca-card',
  title: '여백 줄이기',
  status: 'in_progress',
  current: ['review'],
  attempt: 2,
  steps: [
    {
      step: 'intake',
      bead: 'b1',
      status: 'closed',
      verdict: '신규',
      outcome: 'pass',
      updated_at: '2026-12-17T06:14:55Z',
    },
    {
      step: 'intake-work',
      bead: 'b2',
      status: 'closed',
      verdict: '신규',
      outcome: 'pass',
      attempt: 1,
      updated_at: '2026-12-17T06:14:01Z',
    },
    {
      step: 'investigate',
      bead: 'b3',
      status: 'closed',
      outcome: 'skipped',
      updated_at: '2026-12-17T06:14:53Z',
    },
    {
      step: 'investigate-work',
      bead: 'b4',
      status: 'closed',
      outcome: 'skipped',
      updated_at: '2026-12-17T06:14:53Z',
    },
    {
      step: 'plan',
      bead: 'b5',
      status: 'closed',
      outcome: 'skipped',
      updated_at: '2026-12-17T06:14:50Z',
    },
    {
      step: 'implement',
      bead: 'b6',
      status: 'closed',
      verdict: 'PR등록',
      outcome: 'pass',
      updated_at: '2026-12-17T06:51:46Z',
    },
    {
      step: 'implement-work',
      bead: 'b7',
      status: 'closed',
      verdict: 'PR등록',
      outcome: 'pass',
      attempt: 1,
      updated_at: '2026-12-17T06:50:55Z',
    },
    {
      step: 'vr-loop',
      bead: 'b8',
      status: 'open',
      verdict: '권고만',
      updated_at: '2026-12-17T07:30:34Z',
    },
    {
      step: 'verify',
      bead: 'b9',
      status: 'closed',
      verdict: '테스트실패',
      outcome: 'pass',
      attempt: 1,
      updated_at: '2026-12-17T07:00:00Z',
    },
    {
      step: 'verify',
      bead: 'b10',
      status: 'closed',
      verdict: '전체통과',
      outcome: 'pass',
      attempt: 2,
      updated_at: '2026-12-17T07:20:00Z',
    },
    { step: 'review', bead: 'b11', status: 'open', attempt: 2, updated_at: '2026-12-17T07:21:00Z' },
    { step: 'merge-hotfix', bead: 'b12', status: 'open', updated_at: '2026-12-17T05:52:07Z' },
    { step: 'release', bead: 'b13', status: 'open', updated_at: '2026-12-17T05:52:12Z' },
  ],
};

export const FORMULA: WorkflowRulesFormula = {
  name: 'inbox-card',
  description: '',
  steps: STEPS,
  vars: [],
  rules: RULES,
  cards: [CARD],
};
