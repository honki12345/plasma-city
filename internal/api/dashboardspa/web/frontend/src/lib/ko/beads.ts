// 카드(Beads) 화면과 카드 상세의 한국어 문구. 용어는 lib/ko/README.md 용어표를 따른다.
// 카드 상태값(open/in_progress/…)의 화면 글자는 common.ts의 beadStatusLabel을 쓴다.
import { beadStatusLabel, COMMON } from './common';

export const BEADS = {
  // 머리
  title: '카드',
  loadingBeads: '카드 불러오는 중.',
  allStatuses: '모든 상태',
  openWork: '열린 일',
  newBead: '새 카드',
  refresh: COMMON.refresh,
  loading: COMMON.loading,
  refreshing: COMMON.refreshing,

  // 요약 줄
  synopsisCount: (status: string, n: number) => `${beadStatusLabel(status)} ${n}`,
  noBeadsOnRig: (rig: string) => `${rig}에 카드가 없습니다.`,
  queueEmptyShort: '카드함이 비어 있습니다.',
  showingOf: (shown: number, total: number) => COMMON.showingOf(shown, total),

  // 알림 줄
  truncated: (fetched: number | undefined, total: number | undefined, limit: number | string) =>
    `카드함 카드 ${total}개 중 ${fetched}개만 불러왔습니다. 그 뒤에 할 일이 있으면 불러오기 한도(지금 ${limit})를 올리세요.`,
  rigFilterPrefix: '저장소',
  rigFilterSuffix: '만 보는 중.',
  clear: COMMON.clear,

  // 찾기·거르기
  searchPlaceholder: 'ID, 제목, 라벨, 담당으로 카드 찾기',
  searchAria: '카드 찾기',
  statusLegend: '상태',
  rig: COMMON.rig,
  rigFilterAria: '저장소 거르기',
  allRigs: COMMON.allRigs,
  noMatch: '일치하는 카드가 없습니다.',
  queueEmpty: '지금 카드함이 비어 있습니다.',

  // 카드 닫기
  close: COMMON.close,
  closing: '닫는 중',
  closeBead: '카드 닫기',
  closeTitle: (id: string) => `${id} 닫기`,
  closeConfirm: '이 카드를 닫을까요? 닫힘으로 표시되고 열린 카드 목록에서 빠집니다.',
  closedMessage: (id: string) => `${id} 카드를 닫았습니다.`,
  closeFailed: '카드 닫기 실패',
  cancel: COMMON.cancel,

  // 새 카드
  createAndSling: '만들고 맡기기',
  creating: '만드는 중',
  createdMessage: (id: string, agent: string) => `${id} 카드를 만들어 ${agent}에게 맡겼습니다.`,
  createFailed: '만들고 맡기기 실패',
  formTitle: '제목',
  formBody: '본문',
  formAgent: COMMON.agent,

  // 살필 것(내 차례) — ca-y1mxzx: 따로 있던 위 목록 대신 요청 줄에 붙는다
  needsYou: '내 차례',
  open: '열기',
  openDecision: '결정 열기',
  /** 결정 카드가 기다리는 줄: 「결정 기다림 14시간째 · 기획(…)」 */
  decisionWaiting: (step: string) => `결정 기다림 · ${step}`,
  decisionWaitingFor: (age: string, step: string) => `결정 기다림 ${age}째 · ${step}`,

  // 요청 거르기(ca-y1mxzx): 비즈 상태 대신 요청 기준 두 칸
  requestStatusLegend: '요청 상태',
  requestActive: '진행 중',
  requestDone: '끝남',
  requestChip: (label: string, n: number | null) => (n === null ? label : `${label} ${n}`),
  synopsisRequests: (active: number, mine: number) =>
    mine > 0 ? `진행 중 요청 ${active} · 내 차례 ${mine}.` : `진행 중 요청 ${active}.`,
  synopsisDone: (n: number) => `끝난 요청 ${n}.`,

  // 보드
  columns: {
    ready: '준비됨',
    open: '열림',
    in_progress: '진행 중',
    blocked: '막힘',
    done: '끝남',
  },
  selectTitle: (id: string) => `${id} 고르기`,
  needsCount: (n: number) => `막힘 ${n}`,
  blocksCount: (n: number) => `막음 ${n}`,
  unresolved: '못 찾음',
  /** 받아 온 목록(대개 열린 카드만)에 없는 앞 카드 수 — 대개 닫힌 카드라 경고가 아니다. */
  outsideListCount: (n: number) => `목록 밖 ${n}`,
  outsideListTitle: '받아 온 목록에 없는 연결 카드(대개 닫힌 카드)',

  // 의존성 묶음 목록·그래프(ca-l7x0z)
  groupsAria: '의존성 묶음',
  groupCount: (n: number) => `비즈 ${n}장`,
  groupClosedCount: (n: number) => `끝남 ${n}`,
  groupInProgress: '진행 중',
  groupNoInProgress: '진행 중인 비즈 없음',
  groupDone: '끝남',
  /** 이어 붙인 요청(.2)처럼 진행표가 둘 이상인 줄을 펼쳤을 때 그래프마다 다는 제목 */
  groupRunCaption: (n: number, rootId: string | null) =>
    rootId === null ? `진행표 ${n}` : `진행표 ${n} · ${rootId}`,
  groupExpand: (title: string) => `${title} 그래프 펼치기`,
  groupCollapse: (title: string) => `${title} 그래프 접기`,
  groupLoading: '묶음 비즈를 모두 불러오는 중 — 지금은 열린 비즈만 그렸습니다.',
  groupLoadFailed: '끝난 비즈를 불러오지 못해 열린 비즈만 그렸습니다.',
  graphAria: (title: string) => `${title} 의존성 그래프`,
  graphLegendInProgress: '● 진행 중(채운 상자)',
  graphLegendOpen: '○ 열림(빈 상자)',
  graphLegendBlocked: '⊘ 막힘(점선 상자)',
  graphLegendClosed: '✓ 끝남(흐리게)',
  graphLegendBlocks: '━ 막음(실선)',
  graphLegendTracks: '┄ 추적 등 그 밖의 연결(점선)',
  graphHoverUp: '앞(이 비즈가 기다리는 것)',
  graphHoverDown: '뒤(이 비즈를 기다리는 것)',
  graphHoverOpen: '누르면 상세 창',
  looseTitle: '따로 있는 비즈',
  looseHint: '의존성으로 이어진 비즈가 없는 비즈',
  looseNeedsYou: (n: number) => `내 차례 ${n}`,
  requestTag: '요청',

  // 연결
  dependencies: '연결',
  noDependencies: '연결이 없습니다.',
  /** 이 카드가 기다리는 앞 카드(needs = blocked by). */
  needs: '막힘',
  /** 이 카드가 막고 있는 뒤 카드. */
  blocks: '막음',
  openTitle: (id: string) => `${id} 열기`,
  outsideWindow: '불러온 범위 밖',

  // 실시간 진행 창
  liveRunNoSession: '이 카드의 실행 중인 세션을 찾지 못했습니다.',
  liveRunStream: '관리자(supervisor) 세션 흐름에서 받는 실시간 대화 기록.',
  liveRunSnapshot: '관리자(supervisor) 대화 기록 API에서 받은 저장본.',

  // 카드 본문
  formulaTemplate: '순서표 틀',
  templateIntro1: '이 카드는 순서표 틀이라 할 일이 아닙니다. 모든',
  templateIntroFallback: '순서표',
  templateIntro2: '진행이 이 틀에서 만들어집니다. 상태',
  templateIntro3:
    '는 「만들 수 있음」을 뜻하는 pc 시스템 약속입니다. 손대거나 재촉하거나 닫지 마세요.',
  formulaInstance: '순서표 진행',
  instanceIntroFallback: '순서표',
  instanceIntroSuffix: '순서표의 한 번 진행.',
  status: '상태',
  type: '종류',
  assignee: '담당',
  created: '만든 때',
  templateOrigin: '틀 출처',
  templateOriginNote:
    '이 순서표가 어디서 왔는지 추적하려고 남겨 둡니다. 출처 카드와 대상은 오래됐을 수 있고, 순서표는 이제 담당 묶음이 맡기는 곳 어디서나 쓰입니다.',
  contract: '계약',
  ref: '참조',
  originBead: '출처 카드',
  originTarget: '출처 대상',
  labels: '라벨',
  recipe: '순서표 내용',
  description: '설명',
  noDescription: '설명이 없습니다.',

  // 카드 상세 창
  bead: COMMON.bead,
  viewLiveRun: '실시간 진행 보기',
  notFound: '이 결정은 이미 처리되었거나 지워졌습니다.',
  notFoundDetail:
    '가리키던 카드가 관리자(supervisor)에 더 이상 없습니다. 이 링크가 뜬 뒤 닫혔거나 정리된 것 같습니다.',
  fetchingBead: '카드 불러오는 중.',
  noBead: '카드가 없습니다.',
  fetchFailed: '카드 불러오기 실패',

  // 관련 항목
  related: '관련 항목',
  asOf: (when: string) => `${when} 기준`,
  relatedLoading: '관련 항목 불러오는 중.',
  relatedNone: '관련 항목이 없습니다.',
  relatedPartial: '일부만: 몇몇 출처를 불러오지 못해 링크가 빠졌을 수 있습니다.',
  showDetail: '자세히 보기',
  hideDetail: '자세히 접기',
  resolvedCount: (n: number) => `찾음 ${n}`,
  unresolvedCount: (n: number) => `못 찾음 ${n}`,
  candidatesCount: (n: number) => `후보 ${n}`,
  candidates: (n: number) => `후보 ${n}개`,
  none: COMMON.none,
  more: (n: number) => `+ ${COMMON.more(n)}`,
  groups: {
    bead: '카드',
    session: '세션',
    github_pr: 'PR',
    github_issue: '이슈',
    formula_run: '순서표 진행',
    order_run: '예약 진행',
  },
} as const;

/** 카드 연결 종류(bd dep type) → 화면 글자. 모르는 종류는 그대로. */
const DEP_KIND: Record<string, string> = {
  blocks: '막음',
  'parent-child': '상위·하위',
  related: '관련',
  tracks: '추적',
  'discovered-from': '발견 출처',
  'conditional-blocks': '조건부 막음',
  'waits-for': '기다림',
  duplicates: '중복',
  supersedes: '대체',
};

export function depKindLabel(kind: string): string {
  return DEP_KIND[kind] ?? kind;
}
