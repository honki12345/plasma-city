// 대시보드 틀(머리줄·도시 고르기·오류 화면)과 공통 부품의 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다.

/** SSE 연결 상태값 → 화면 글자. */
const SSE_STATE: Record<string, string> = {
  open: '열림',
  connecting: '연결 중',
  degraded: '불안정',
  closed: '닫힘',
};

export const FRAME = {
  // 앱 틀
  configUnavailable: '설정 불러오지 못함:',
  configHint: '설정을 불러올 때까지 일부 조작이 막힐 수 있습니다.',
  notFoundTitle: '없는 페이지',
  notFoundBody: '이 주소에 맞는 대시보드 화면이 없습니다.',
  viewFailedTitle: '화면을 그리지 못했습니다.',
  viewFailedBody: '오류는 로컬 대시보드 기록에 남겼습니다. 새로 고침하면 이 화면을 다시 엽니다.',

  // 도시 고르기(처음 화면)
  resolvingCity: '도시 찾는 중…',
  unknownCity: (name: string) => `「${name}」 도시는 이 supervisor에 등록되어 있지 않습니다.`,
  availableCities: '고를 수 있는 도시:',
  cityStoppedTag: '· 멈춤',
  noCities: '이 supervisor에 등록된 도시가 없습니다.',
  createFromTerminal: '터미널에서 만드세요:',
  initExplain:
    '명령은 도시 폴더를 만들고 supervisor에 등록한 뒤 조율기를 시작합니다. 그다음 이 페이지를 새로 고치세요. 처음부터 따라 하려면',
  gettingStartedGuide: '시작 안내서',
  initExplainTail: '를 보세요.',
  citiesLoadFailed: '도시 목록을 불러오지 못했습니다.',
  citiesLoadFailedFallback: '도시 목록 불러오기 실패',
  retry: '다시 시도',

  // 관리자가 다시 뜨는 동안 화면을 덮는 안내(ca-v9c8g · 화면 덮개 ca-3t3mww)
  cityRestartLabel: '도시가 다시 뜨는 중',
  cityRestartUnreachableSub: '배포 뒤 자동 재시작 · 고장 아님',
  cityRestartPhaseSub: '보통 3분 · 다 뜨면 저절로 다시 연결',
  cityRestartSlowTitle: '예상보다 오래 걸려요',
  cityRestartSlowSub: '관리자 기록을 확인해 보세요',
  cityRestartLogPath: '~/.pc/supervisor.log',
  cityRestartCopyLog: '기록 경로 복사',
  cityRestartCopyError: '오류 복사',
  cityRestartCopied: '복사됨',
  cityRestartCopyFailed: '복사 못 함',
  cityRecoveredTitle: (took: string) => `다시 연결됐어요 · ${took}`,
  cityRecoveredSub: '덮개가 걷히고 화면을 새로 고칩니다',
  cityRestartPhase: {
    loading_config: '설정 읽는 중',
    starting_bead_store: '카드함 여는 중',
    resolving_formulas: '순서표 읽는 중',
    adopting_sessions: '세션 다시 붙이는 중',
    starting_agents: '담당 띄우는 중',
  } as Record<string, string>,
  cityRestartPhaseUnknown: '도시 띄우는 중',
  cityRestartUnreachable: '관리자에 다시 연결하는 중',
  cityRestartStepRing: (step: number, total: number) => `${step}/${total}`,
  cityRestartStepAria: (step: number, total: number) => `${total}단계 중 ${step}단계`,
  cityRestartElapsed: (text: string) => `${text} 지남`,
  // 관리자가 도시를 띄우지 못했을 때(status=init_failed · 진짜 고장 · 리뷰 ca-buph0)
  cityInitFailedTitle: '도시를 띄우지 못했어요',
  cityInitFailedBody: '기다려도 저절로 뜨지 않아요. 관리자 기록을 확인해 보세요.',
  minutesSeconds: (min: number, sec: number) => (min > 0 ? `${min}분 ${sec}초` : `${sec}초`),

  // 머리줄
  switchCity: '도시 바꾸기',
  unknownCityOption: (name: string) => `${name} (알 수 없음)`,
  stoppedCitySuffix: ' (멈춤)',
  readingAs: (who: string) => `· ${who} 메일함 보는 중`,
  readOnlyTag: '· 읽기 전용',

  // 읽기 전용
  readOnlyControlTitle: '읽기 전용: 바꾸는 조작이 막혀 있습니다',

  // 공통 부품
  noData: '자료 없음',
  searchListLabel: '목록에서 찾기',
  sseLive: '실시간',
  sseConnecting: '연결 중',
  sseDegraded: '불안정',
  sseOffline: '끊김',
  sseTitle: (state: string) => `SSE 연결: ${SSE_STATE[state] ?? state}`,

  // 화면 오류 줄
  loadFailed: '불러오지 못함',
  relatedLoadFailed: '연결된 항목 불러오지 못함',
  sessionLoadFailed: '세션을 불러오지 못했습니다.',
} as const;
