// 홈 화면(계기판 홈 CockpitHome, 조용한 홈 AmbientHome) 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다.

import { COMMON, NAV } from './common';

/** 계기판에서 값을 읽지 못했을 때. */
const UNREADABLE = '읽을 수 없음';

/** 계기판 홈(CockpitHome)과 계기판 부품(components/cockpit). */
export const COCKPIT = {
  title: NAV.home,
  synopsis: (city: string | null, activeSessions: string, running: string, tokensToday: string) =>
    `${city ?? COMMON.city} · 일하는 세션 ${activeSessions} · 실행 중 ${running} · 오늘 토큰 ${tokensToday}`,
  pauseInstruments: '계기판 멈추기',
  resumeInstruments: '계기판 다시 움직이기',
  needsYou: '훈기님 차례',

  // 계기 이름
  modelCallsToday: '오늘 모델 호출',
  estimatedToday: (usd: string) => `오늘 추정 비용 ${usd}`,
  activeSessions: '일하는 세션',
  tokensPerMinute: '분당 토큰',
  burnPerHour: '시간당 비용 · $',
  last24Hours: '최근 24시간',
  tokensIn: '입력 토큰',
  tokensOut: '출력 토큰',
  modelCalls: '모델 호출',
  estCost: '추정 비용',
  runsInFlightCanonical: '진행 중인 순서표 · 기준 상태',
  liveSessionContext: '실시간 세션 맥락',
  formulaRunProgress: '순서표 진행',
  systems: '계통',

  // 안내 문구
  waitingFirstSample: '첫 사용량 표본 기다리는 중',
  noLiveSessionContext: '보고된 세션 맥락 없음',
  rateBasis24h: '24시간 평균',
  usageNotLocal: '사용량 기록이 이 도시에 없음',
  usageRecordingOff: '사용량 기록 꺼짐',
  usageEstimatePartial: '사용량 추정이 일부만 있음',
  costExcludesUnpriced: '가격을 모르는 모델 호출은 비용에서 빠짐',
  loadingRunProgress: '순서표 진행 불러오는 중…',
  runProgressUnavailable: COMMON.unavailable('순서표 진행'),
  runProgressStale: '순서표 진행 오래됨',
  noRunsInFlight: '진행 중인 순서표 없음',

  // 읽기 상태(readingNote) — 대상 이름과 안내
  source: {
    usage: '사용량',
    cityStatus: '도시 상태',
    runStates: '진행 상태',
    sessions: '세션',
  },
  loadingSource: (what: string) => `${what} 불러오는 중…`,
  sourceUnavailable: (what: string) => COMMON.unavailable(what),
  sourceStale: (what: string) => COMMON.stale(what),
  cityStatusPartial: '도시 상태가 일부만 있음',
  runProjectionPartial: '진행 상태가 일부만 있음',
  sessionListPartial: '세션 목록이 일부만 있음',

  // 계통(systems) 표시등
  lamp: {
    feed: '실시간 소식',
    store: 'Dolt 카드함',
    mail: NAV.mail,
    agents: NAV.agents,
  },
  lampState: {
    healthy: '정상',
    warning: '주의',
    unknown: COMMON.unknown,
  } as Record<string, string>,
  connection: {
    open: '연결됨',
    connecting: '연결 중',
    degraded: '불안정',
    disconnected: '끊김',
  },
  unavailable: UNREADABLE,
  notReported: '보고 없음',
  provenance: {
    stale: '오래됨',
    partial: '일부만 받음',
  },
  lastReported: (provenance: string, value: string) => `${provenance} · 마지막 보고 ${value}`,
  storeHealth: {
    healthy: '정상',
    maintenanceFailed: '정비 실패',
    maintenanceOverdue: '정비 밀림',
  },
  unread: (n: number) => `안 읽음 ${n}`,
  quarantined: (n: number) => `격리됨 ${n}`,
  agentsRunning: (running: number, total: number) => `실행 중 ${running}/${total}`,

  // 진행 줄(pipeline) 구간 이름
  pipeline: {
    pending: '대기',
    active: '실행 중',
    waiting: '기다림',
    canceling: '멈추는 중',
  },

  // 계기 부품 aria-label·글자
  reading: (label: string, value: string | number | null) =>
    `${label}: ${value === null ? UNREADABLE : value}`,
  recentModelActivity: '최근 모델 활동',
  recentActivityReading: (invocations: number) =>
    `최근 모델 활동: 지금 구간 호출 ${invocations}회`,
  recentActivityUnavailable: `최근 모델 활동: ${UNREADABLE}`,
  samples: (n: number) => `표본 ${n}개`,
  collectingSamples: '표본 모으는 중',
  pipelineReading: (available: boolean) =>
    `진행 중인 순서표: ${available ? '현재' : UNREADABLE}`,
  contextUsed: (label: string, pct: number) => `${label}: 맥락 ${pct}% 사용`,
  stageOf: (label: string, stage: number, total: number) => `${label}: ${total}단계 중 ${stage}단계`,
  retryAttempt: (attempt: number) => `, 재시도 ${attempt}회차`,
  retryShort: (attempt: number) => `재시도 ${attempt}회차`,
  lampReading: (label: string, state: string, value: string) => `${label}: ${state}, ${value}`,
} as const;

/** 조용한 홈(AmbientHome)과 components/ambient. */
export const AMBIENT = {
  title: NAV.home,
  synopsis: (city: string, activeRuns: number, inProgress: number | null) =>
    `${city}, 진행 중인 순서표 ${activeRuns}개${
      inProgress === null ? '' : `, 진행 중 카드 ${inProgress}개`
    }`,
  censusUnavailable: (error: string) => `집계 불러오지 못함: ${error}.`,
  runDataUnavailable: '진행 데이터를 불러오지 못했습니다.',

  // 첫 방문 안내(FirstRunNote)
  firstRunNote: `처음 오셨나요? 이 화면은 Plasma City 작업 공간의 조용한 홈으로, 진행 중인 순서표를 차분히 셉니다. 잘 돌아가는 일은 일부러 조용히 두고, 운영자(훈기님)의 결정이 필요한 진행이 있을 때만 알립니다. 전체 기록은 위쪽 ${NAV.agents}·${NAV.beads}·${NAV.runs}·${NAV.mail}에 있습니다.`,
  dismiss: COMMON.close,

  // 첫 줄 집계(PhaseCensus)
  inFlight: (n: number) => `진행 중 ${n}`,
  waiting: (n: number) => `기다림 ${n}`,
  nothingFailing: '실패 없음',
  failing: (n: number) => `실패 ${n}`,
  ofKnown: (known: number) => ` (확인된 ${known}개 중)`,

  // 둘째 줄 문장(StatusSentence)
  waitingOnYourDecision: (age: string) => `훈기님 결정을 ${age}째 기다리는 중.`,
  waitingOnReviewVerdict: (age: string) => `검토 판정을 ${age}째 기다리는 중.`,
  ageMinutes: (n: number) => `${n}분`,
  ageHours: (n: number) => `${n}시간`,
  ageDays: (n: number) => `${n}일`,

  // 살필 줄(ConcernRegion) 사유
  reason: {
    needsOperator: '훈기님 차례',
    stalled: '멈춤',
  },
} as const;
