// 담당(Agents) 화면, 담당 상세, 일하는 담당, 담당 고르기 칸의 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다. 담당 이름·별칭·ID·저장소 이름은 데이터라 바꾸지 않는다.
import { COMMON, NAV } from './common';

/** 이름 뒤에 붙는 「로/으로」. 받침 없음·ㄹ 받침은 「로」, 한글이 아니면 「(으)로」. */
export function roParticle(word: string): string {
  const code = word.trim().slice(-1).charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  }
  return '(으)로';
}

/** 담당 목록 맨 위 요약의 묶음 이름. 키는 Agents.tsx의 SynopsisBucket(영어 키 그대로). */
const SYNOPSIS_BUCKET: Record<string, string> = {
  active: '일하는 중',
  idle: '쉬는 중',
  detached: '세션 없음',
  'rate-limited': '사용 한도',
  stuck: '멈춤',
  suspended: '일시 중지',
};

/** supervisor가 주는 담당 활동값(activity) → 화면 글자. 모르는 값은 그대로. */
const AGENT_ACTIVITY: Record<string, string> = {
  idle: '쉬는 중',
  'in-turn': '응답 중',
  in_turn: '응답 중',
  unknown: COMMON.unknown,
};

export function agentActivityLabel(activity: string): string {
  return AGENT_ACTIVITY[activity] ?? activity;
}

/** 담당 목록(/agents) 화면. */
export const AGENTS = {
  title: NAV.agents,
  rosterUnavailable: '담당 목록을 불러오지 못했습니다.',
  noneConfigured: '설정된 담당이 없습니다.',
  noneMatch: '찾는 말이나 필터에 맞는 담당이 없습니다.',
  synopsisPart: (bucket: string, n: number) => `${SYNOPSIS_BUCKET[bucket] ?? bucket} ${n}`,
  rosterPartial: '담당 목록 일부만',
  rosterPartialTitle: '담당 출처 일부를 불러오지 못했습니다',
  colAgent: COMMON.agent,
  colState: '상태',
  colActivity: '활동',
  colContext: '맥락',
  colLastActive: '마지막 활동',
  orphanTitle: (name: string) =>
    `${name}: 설정은 있지만 실행 중이 아님. 상세에 살아 있는 세션이 없습니다`,
  openDetailTitle: (name: string) => `${name} 상세 열기`,
  attachedTrailing: '접속',
  unavailableTitle: (reason: string) => `쓸 수 없음: ${reason}`,
  needsYou: '내 차례',
  running: '실행 중',
  contextScaledTitle: (pct: number, window: string) =>
    `pc는 ${window}토큰 창 기준 ${pct}%로 보고함. 모델의 실제 창 기준으로 다시 셈`,
  approve: '승인',
  approving: '승인하는 중',
  deny: '거절',
  denying: '거절하는 중',
  peek: '엿보기',
  copyAttach: '접속 명령 복사',
  copied: '복사함',
  copyFailed: '복사 실패',
  respondedTo: (name: string) => `${name}에게 응답함`,
  responseFailed: '응답 실패',
  availableHeading: '쓸 수 있는 담당',
  searchPlaceholder: '별칭, 저장소, 풀, 제공자로 담당 찾기',
  searchAria: '담당 찾기',
  rigLabel: COMMON.rig,
  rigFilterAria: '저장소 필터',
  allRigs: COMMON.allRigs,
  transcript: '대화 기록',
  resolvingSession: '세션 찾는 중…',
  noLiveSession: (name: string) => `「${name}」에 맞는 살아 있는 세션이 없습니다.`,
  liveCaption: 'supervisor 세션에서 실시간으로 받는 대화 기록.',
  snapshotCaption: 'supervisor 대화 기록 API에서 받은 한 시점 기록.',
  needsYouAria: '내 차례인 담당',
  needsYouHeading: (n: number) => `내 차례 (${n})`,
} as const;

/** 담당 상세(/agents/:slug) 화면과 그 안의 칸들. */
export const AGENT_DETAIL = {
  title: COMMON.agent,
  loadingSessions: '세션 목록 불러오는 중.',
  noSessionAfter: '에 맞는 세션이 없습니다.',
  back: `← ${NAV.agents}`,
  slugHelpBefore: '주소의 이름과 맞는 세션 이름·별칭·ID가 지금 없습니다. 세션 목록은 ',
  slugHelpLink: `${NAV.agents} 화면`,
  slugHelpAfter: '에 있습니다.',
  idLabel: 'ID',
  reasonTitle: (reason: string) => `이유: ${reason}`,
  sessionsFailed: '세션 불러오기 실패',
  assignedBeadsUnavailable: '맡은 카드 불러오지 못함',
  // 맡은 카드
  beadsHeading: '맡은 카드',
  loadingBeads: '카드 불러오는 중.',
  noBeads: '이 담당이 맡은 카드가 없습니다.',
  openBeadTitle: (id: string) => `${id} 열기`,
  // 주고받은 메일
  chatHeading: '주고받은 메일',
  loadingMessages: '메일 불러오는 중.',
  noMessages: '나와 이 담당이 주고받은 메일이 없습니다.',
  // 실시간 엿보기
  livePeek: '실시간 엿보기',
  // 정보 칸
  metaRig: COMMON.rig,
  metaPool: '풀',
  metaProvider: '제공자',
  metaModel: '모델',
  metaContext: '맥락',
  metaAttached: '접속',
  metaCreated: '만든 때',
  metaLastActive: '마지막 활동',
  yes: COMMON.yes,
  no: COMMON.no,
} as const;

/** 「일하는 담당」 칸(components/WorkInFlight.tsx, hooks/activeWorkers.ts). */
export const WORK_IN_FLIGHT = {
  heading: '일하는 담당',
  unavailable: '담당 상태를 불러오지 못했습니다.',
  checking: '담당 상태 확인하는 중…',
  none: '지금 일하는 담당이 없습니다.',
  summary: (total: number, groups: string) => `일하는 담당 ${total}명: ${groups}.`,
  noRig: '저장소 없음',
  openTranscriptTitle: (label: string) => `${label} 대화 기록 열기`,
  openBeadTitle: (id: string) => `${id} 열기`,
  peek: '엿보기',
  transcript: '대화 기록',
  liveCaption: AGENTS.liveCaption,
} as const;

/** 받은 메일 화면 왼쪽의 담당 고르기 칸(components/AgentPanel.tsx). */
export const AGENT_PANEL = {
  toggleCollapsed: `▸ ${NAV.agents}`,
  toggleExpanded: `▾ ${NAV.agents}`,
  /** 운영자 자신의 메일함 이름(사람 이름을 넣지 않는다). */
  myInbox: '내 메일함',
  myInboxReading: '내 메일함 보는 중',
  /** 「mayor 메일함 보는 중」의 뒷부분. 담당 이름은 화면에서 따로 강조해 보인다. */
  readingAsSuffix: ' 메일함 보는 중',
  readingAs: (name: string) => `${name} 메일함 보는 중`,
  /** 접힌 칸에서 담당 이름 아래 줄에 따로 보이는 설명. */
  readingAsCaption: '메일함 보는 중',
  backToOperator: '내 메일함으로 돌아가기',
  readOnlyNote: '읽기 전용. 보내는 메일은 내 이름으로 나갑니다.',
  readOnlyNoteAlways: '읽기 전용. 보내는 메일은 늘 내 이름으로 나갑니다.',
  find: '담당 찾기',
  loadingAliases: '별칭 불러오는 중',
  noneMatch: '맞는 담당이 없습니다.',
  loadingMore: '담당 더 불러오는 중',
  bothUnavailable: '담당 목록과 메일 기록을 둘 다 불러오지 못했습니다.',
  sessionsUnavailable: '담당 목록을 불러오지 못해 메일에서 찾은 별칭만 보입니다.',
} as const;

/** 별칭 묶음 이름(hooks/aliasPriority.ts tierLabel). */
export const ALIAS_TIER = {
  you: '나',
  mayor: 'mayor',
  active: '메일 오간 담당',
  other: '그 밖',
} as const;

/** 운영자 별칭을 화면에 보일 때 쓰는 이름(hooks/aliasPriority.ts displayLabel). */
export const OPERATOR_DISPLAY_NAME = '나';

/** 담당 화면 위 「담당별 모델」 표(components/agent/AgentModelsSection.tsx). */
export const AGENT_MODELS = {
  heading: '담당별 모델',
  aria: '담당별 모델',
  caption:
    '모델과 추론 정도(끄기·아주 낮게·낮게·보통·높게·더 높게·최대)를 한 칸에서 함께 고릅니다. 고르면 바로 저장되고, 새로 뜨는 세션부터 그 모델로 일합니다. 지금 일하는 세션은 하던 카드를 끝낼 때까지 그대로입니다.',
  /** 추론 정도 이름(pi --thinking 단계). 단계 없이 고르면 「기본」(pi 기본 추론). */
  thinking: {
    off: '끄기',
    minimal: '아주 낮게',
    low: '낮게',
    medium: '보통',
    high: '높게',
    xhigh: '더 높게',
    max: '최대',
  } as Record<string, string>,
  thinkingDefault: '기본',
  loading: '담당별 모델 불러오는 중…',
  unavailable: '담당별 모델을 불러오지 못했습니다.',
  none: '모델을 고를 수 있는 담당이 없습니다.',
  selectAria: (agent: string) => `${agent} 모델`,
  saving: '저장하는 중…',
  saveFailed: (agent: string, reason: string) => `${agent} 모델을 저장하지 못했습니다: ${reason}`,
  /** 고른 뒤 안내. running은 지금 일하는 그 담당 세션 수. */
  saved: (role: string, from: string, to: string, running: number) =>
    running > 0
      ? `저장함 · 지금 일하는 ${role} 세션 ${running}개는 하던 카드를 끝낼 때까지 ${from} · 새로 뜨는 ${role} 세션부터 ${to}`
      : `저장함 · 새로 뜨는 ${role} 세션부터 ${to}`,
  changedTag: '바뀜',
} as const;

/** 담당 이름(binding 뒤 이름) → 표에 붙이는 일 이름. 모르는 담당은 이름만 보인다. */
const AGENT_ROLE: Record<string, string> = {
  intake: '접수',
  investigator: '조사',
  planner: '기획',
  impl: '구현',
  verifier: '검증',
  reviewer: '리뷰',
  merger: '병합',
  mayor: 'mayor',
  witness: '감독',
};

export function agentRoleLabel(qualifiedName: string): string | undefined {
  const base = qualifiedName.split('/').pop() ?? qualifiedName;
  const name = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
  return AGENT_ROLE[name];
}
