// 대시보드 공통 한국어 문구. 화면 글자는 모두 lib/ko 아래 사전에서 가져온다.
// 한국어 한 가지만 쓴다(언어 전환 없음). 용어는 lib/ko/README.md 용어표를 따른다.

/** 위쪽 메뉴와 알림 영역 이름. */
export const NAV = {
  home: '홈',
  agents: '담당',
  beads: '카드',
  runs: '진행',
  mail: '메일',
  activity: '활동',
  health: '상태',
} as const;

/** 카드(bead) 상태값 → 화면 글자. 모르는 값은 원래 값을 그대로 보인다. */
const BEAD_STATUS: Record<string, string> = {
  open: '열림',
  in_progress: '진행 중',
  blocked: '막힘',
  deferred: '미룸',
  closed: '닫힘',
  pinned: '고정',
  hooked: '걸림',
  tombstone: '삭제됨',
};

export function beadStatusLabel(status: string): string {
  return BEAD_STATUS[status] ?? status;
}

/** 담당·세션 상태값 → 화면 글자. */
const SESSION_STATE: Record<string, string> = {
  active: '일하는 중',
  running: '실행 중',
  awake: '깨어 있음',
  'rate-limited': '사용 한도',
  rate_limited: '사용 한도',
  waiting: '기다림',
  failed: '실패',
  closed: '닫힘',
  errored: '오류',
  stuck: '멈춤',
  detached: '세션 없음',
  asleep: '잠듦',
  idle: '쉬는 중',
  creating: '만드는 중',
  stopped: '멈춤',
  suspended: '일시 중지',
  draining: '마무리 중',
  quarantined: '격리됨',
  starting: '시작 중',
  drained: '마무리됨',
  archived: '보관됨',
  orphaned: '주인 없음',
  'awaiting input': '입력 기다림',
};

export function sessionStateLabel(state: string): string {
  return SESSION_STATE[state] ?? state;
}

/** 진행(run) 단계 상태값 → 화면 글자. */
const RUN_STATUS: Record<string, string> = {
  pending: '대기',
  ready: '준비됨',
  running: '실행 중',
  active: '진행 중',
  in_progress: '진행 중',
  blocked: '막힘',
  failed: '실패',
  succeeded: '성공',
  completed: '끝남',
  done: '끝남',
  closed: '닫힘',
  skipped: '건너뜀',
  canceled: '취소됨',
  cancelled: '취소됨',
  open: '열림',
  unknown: '알 수 없음',
};

export function runStatusLabel(status: string): string {
  return RUN_STATUS[status] ?? status;
}

export const COMMON = {
  loading: '불러오는 중',
  loadingDots: '불러오는 중…',
  refreshing: '새로 고치는 중',
  refresh: '새로 고침',
  cancel: '취소',
  close: '닫기',
  clear: '지우기',
  back: '뒤로',
  save: '저장',
  send: '보내기',
  search: '찾기',
  all: '전체',
  none: '없음',
  yes: '예',
  no: '아니오',
  unknown: '알 수 없음',
  unknownError: '알 수 없는 오류',
  requestFailed: '요청 실패',
  noItems: '항목이 없습니다.',
  unavailable: (what: string) => `${what} 불러오지 못함`,
  stale: (what: string) => `${what} 오래됨 · 새로 고침 실패`,
  more: (n: number) => `${n}개 더`,
  showingOf: (shown: number, total: number) => `${total}개 중 ${shown}개 표시.`,
  city: '도시',
  rig: '저장소',
  allRigs: '모든 저장소',
  agent: '담당',
  bead: '카드',
  formula: '순서표',
  readOnly: '읽기 전용',
  light: '밝게',
  dark: '어둡게',
  switchTheme: (toDark: boolean) => (toDark ? '어두운 화면으로 바꾸기' : '밝은 화면으로 바꾸기'),
} as const;
