// 진행(Runs) 화면과 진행 상세(순서표 진행 그림) 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다. 단계 이름(intake, review …)과
// 카드·순서표 이름은 데이터라 바꾸지 않는다.

/** 진행 목록(/runs) 화면. */
export const RUNS = {
  title: '순서표 진행',
  phaseGrammar: '단계 흐름: 접수 → 구현 → 리뷰 → 승인 → 마무리.',
  loadingLanes: '진행 줄 불러오는 중.',
  loadingRuns: '순서표 진행 불러오는 중.',
  activeSynopsis: (n: number) => `supervisor 카드함 전체에서 진행 중인 순서표 ${n}개.`,
  countsUnavailable: (error: string) => `진행 수 불러오지 못함: ${error}.`,
  unavailable: '순서표 진행 불러오지 못함',
  fixtureData: '시험 데이터',
  liveUnavailable: '실시간 데이터 불러오지 못함',
  stale: '오래됨',
  staleAgo: (rel: string) => `오래됨 · ${rel} 전`,
  partial: '진행 일부만',
  partialTitle: '일부 저장소의 최근 진행을 불러오지 못해 줄 목록이 빠졌을 수 있습니다',
  hideHistoryAria: '지난 순서표 진행 숨기기.',
  noHistoryAria: '지금 범위에 끝난 순서표 진행이 없습니다.',
  showHistoryAria: (n: number) => `끝난 순서표 진행 ${n}개 보기.`,
  hideHistory: '지난 진행 숨기기',
  showHistory: '지난 진행 보기',
  showHistoryCount: (n: number) => `지난 진행 보기 (${n})`,
} as const;

/** 진행 줄 지도(RunMap)와 줄 한 칸(LaneCard). */
export const RUN_MAP = {
  dataUnavailable: (error: string) => `진행 데이터 불러오지 못함: ${error}.`,
  sourcesPartial: '진행 출처 일부를 불러오지 못해 줄 목록이 빠졌을 수 있습니다.',
  noActive: '지금 진행 중인 순서표가 없습니다.',
  completedTrailer: (n: number) => ` (끝난 진행 ${n}개)`,
  showFewer: '접기',
  showMoreRuns: (n: number) => `진행 ${n}개 더 보기`,
  showMore: (n: number) => `${n}개 더 보기`,
  blockedRegion: '막힌 진행',
  blockedHeading: (n: number) => `막힘 (${n})`,
  historicalRegion: '지난 진행',
  historicalHeading: '지난 진행',
  noHistorical: '지금 범위에 끝난 진행이 없습니다.',
  showingRecent: (shown: number, total: number) => `전체 ${total}개 중 최근 ${shown}개 표시`,
  countActive: '진행 중',
  countDesign: '설계',
  countBugfix: '버그 수정',
  countOther: '기타',
  countBlocked: '막힘',
  // LaneCard
  staleMark: '· 오래됨',
  noActivitySince: (since: string) => `${since} 이후 활동 없음`,
  noRecentActivity: '최근 활동 없음',
  rootBead: '진행 시작 카드',
  assignedTo: '담당',
} as const;

/** 진행 단계 줄(StageLadder) 단계 상태값 → 화면 글자. common.ts runStatusLabel과 같은 말. */
const STAGE_STATUS: Record<string, string> = {
  pending: '대기',
  active: '진행 중',
  complete: '끝남',
  blocked: '막힘',
};

export function stageStatusLabel(status: string): string {
  return STAGE_STATUS[status] ?? status;
}

/** 단계 줄 이름(화면 읽기 도구용). label은 진행 제목. */
export const STAGE_LADDER = {
  aria: (label: string) => `${label} 단계`,
  stageTitle: (stage: string, status: string) => `${stage}: ${stageStatusLabel(status)}`,
} as const;

/** 진행 상세(/runs/:runId) 화면. */
export const RUN_DETAIL = {
  title: '순서표 진행',
  loadingDetail: '진행 상세 불러오는 중.',
  loadingRun: '순서표 진행 불러오는 중.',
  warmingUnknown:
    '이 진행은 아직 기록되는 중일 수 있습니다(새 작업이 보이기까지 몇 분 걸릴 수 있음). 또는 더 이상 없는 진행일 수 있습니다.',
  unsupported:
    '이 진행은 단계별 상세를 볼 수 없습니다(v1/wisp 진행은 목록 전용). 진행 목록에서만 보입니다.',
  notFound:
    '이 진행의 상세 스냅숏을 찾지 못했습니다. v1/wisp 진행이거나, 스냅숏이 남지 않은 끝난 진행이거나, 더 이상 없는 진행일 수 있습니다.',
  unavailable: '순서표 진행 불러오지 못함.',
  synopsis: (nodes: number, statuses: string) => `단계 ${nodes}개. ${statuses}.`,
  noNodeStatus: '단계 상태 아직 없음',
  statusPart: (label: string, count: number) => `${label} ${count}`,
  invalidScope: '진행 범위 주소가 잘못되었습니다.',
  snapshot: (version: number | string) => `v${version}`,
  snapshotSeq: (version: number | string, seq: number | string) => `v${version} · 순번 ${seq}`,
  metaFormulaDetail: '순서표 상세',
  metaRoot: '시작 카드',
  metaScope: '범위',
  metaStore: '카드함',
  metadataMissing: '메타데이터 없음',
  titleFallbackTooltip:
    '카드 제목에서 추론한 이름 — supervisor가 이 시작 카드에 pc.formula 값을 정하지 않음',
  inferredFromTitle: '카드 제목에서 추론',
  formulaDetailAvailable: (target: string) => `${target} 대상 사용 가능`,
  formulaDetailMissingTarget: (name: string) => `${name}: 진행 대상 없음`,
  formulaDetailFailure: (failure: string, target: string) => `${target}: ${failure}`,
  partialData: '진행 데이터 일부만:',
} as const;

/** 순서표 상세 불러오기 실패 이유 → 화면 글자. */
const FORMULA_DETAIL_FAILURE: Record<string, string> = {
  timeout: '시간 초과',
  not_found: '찾지 못함',
  invalid_payload: '잘못된 응답',
  empty_response: '빈 응답',
  upstream_error: '상위 서버 오류',
};

export function formulaDetailFailureLabel(failure: string): string {
  return FORMULA_DETAIL_FAILURE[failure] ?? failure;
}

/** 진행 데이터가 일부만 온 이유 → 화면 글자. */
const PARTIAL_REASON: Record<string, string> = {
  supervisor_snapshot_partial: 'supervisor 스냅숏 일부만 옴',
  runtime_bead_read_failed: '실행 중 카드 새로 고침 실패',
  session_list_failed: '세션 목록 불러오기 실패',
  formula_detail_missing_formula_metadata: '순서표 메타데이터 없음',
  formula_detail_missing_run_target: '순서표 진행 대상 없음',
  formula_detail_fetch_failed: '순서표 상세 불러오기 실패',
};

export function partialReasonLabel(reason: string): string {
  return PARTIAL_REASON[reason] ?? reason;
}

/** 순서표 진행 그림(FormulaRunDiagram·FormulaRunNode). */
export const RUN_GRAPH = {
  empty: '이 순서표 진행에는 아직 그려진 단계가 없습니다.',
  region: '순서표 진행 그림',
  heading: '순서표 그림',
  stackedHistory: '쌓인 기록:',
  iterationHistory: (count: number, visible: number | string) =>
    `반복 회차 ${count}개 중 ${visible}회차 표시`,
  attempt: (label: string) => ` · 회차 ${label}`,
  runningAttempt: (value: number | string) => ` · 지금 ${value}회차 실행 중`,
} as const;

/** 단계 종류(construct kind) → 화면 글자. */
const CONSTRUCT_KIND: Record<string, string> = {
  'run-root': '진행 시작점',
  'run-finalize': '마무리',
  step: '단계',
  retry: '재시도',
  'check-loop': '점검 반복',
  scope: '범위',
  condition: '조건',
  fanout: '나눠 보내기',
  expansion: '펼치기',
  'scope-check': '범위 점검',
  spec: '명세',
  control: '제어',
  unknown: '알 수 없음',
};

export function constructKindLabel(kind: string): string {
  return CONSTRUCT_KIND[kind] ?? kind;
}

/** 단계 세션 칸(FormulaRunTabs·RunNodeSessionPanel). */
export const RUN_SESSION = {
  evidence: '진행 근거',
  evidenceViews: '진행 근거 보기',
  sessionTab: '세션',
  selectNode: '세션을 보려면 단계를 고르세요.',
  historicalOnly: '지난 기록만',
  historical: '지난 기록',
  iterations: '반복 회차',
  iterationBase: '기본',
  iteration: (n: number) => `반복 ${n}회차`,
  attempts: '시도 회차',
  attempt: (n: number) => `시도 ${n}회차`,
  executionInstance: '실행 단위',
  bead: '카드',
  transcriptUnavailable: '이 단계의 대화 기록을 볼 수 없습니다.',
  unresolvedRunning: '실행 중인 지금 단계의 세션을 찾지 못했습니다.',
  unresolved: '이 단계의 세션을 찾지 못했습니다.',
  notStarted: '이 단계는 아직 세션을 시작하지 않았습니다.',
  streamTitle: (label: string) => `세션 실시간 연결: ${label}`,
  streamLive: '실시간',
  streamConnecting: '연결 중',
  streamOffline: '끊김',
  streamDegraded: '불안정',
  streamSnapshot: '스냅숏',
} as const;

/**
 * 진행 줄 머리(phaseLabel)와 단계 사다리 이름(stage.label) → 화면 글자.
 * 서버(runproj)가 정한 영어 이름표 중 알려진 것만 바꾸고, 모르는 이름(팩이 정한 단계 이름)은 그대로 보인다.
 */
const PHASE_LABEL: Record<string, string> = {
  active: '진행 중',
  blocked: '막힘',
  complete: '끝남',
  failed: '실패',
  intake: '접수',
  implementation: '구현',
  review: '리뷰',
  approval: '승인',
  finalization: '마무리',
  finalize: '마무리',
  reproduction: '재현',
  audit: '점검',
  classify: '분류',
  'human approval': '사람 승인',
  publish: '게시',
  'dispatch fix': '수정 맡기기',
  'plan approval': '계획 승인',
  'design review': '설계 리뷰',
  implement: '구현',
  'code review': '코드 리뷰',
  'open pr': 'PR 열기',
  ci: 'CI',
  merge: '병합',
  design: '설계',
  plan: '계획',
};

export function phaseDisplayLabel(label: string): string {
  const key = label.trim().toLowerCase();
  const round = /^review round (\d+)$/.exec(key);
  if (round) return `리뷰 ${round[1]}회차`;
  return PHASE_LABEL[key] ?? label;
}

/** 진행 목록의 하위 보기(진행 목록 · 규칙 전체 보기). */
export const RUNS_VIEW = {
  switchAria: '진행 화면 하위 보기',
  runs: '진행 목록',
  rules: '규칙 전체 보기',
  rulesLoading: '규칙 화면 불러오는 중.',
  rulesListFailed: '규칙 화면 목록을 불러오지 못했습니다',
  rulesPick: '규칙 화면 고르기',
  partAria: '규칙 전체 보기 안의 보기',
  partBoard: '규칙판',
  partDict: '판정 사전',
} as const;

/** 「규칙 전체 보기」 안의 판정 사전. 묶음·행동·설명 글은 규칙표에서 그대로 읽는다. */
export const VERDICT_DICT = {
  heading: '판정 사전',
  intro:
    '규칙표의 판정을 가는 곳(행동)의 묶음별로 모았습니다. 묶음 아래 글은 그 행동의 설명이고, 모든 글은 규칙표에서 그대로 읽습니다.',
  loading: '규칙표 불러오는 중.',
  failed: '규칙표를 불러오지 못했습니다',
  empty: '이 도시의 순서표에는 규칙표가 없습니다.',
  count: (n: number) => `판정 ${n}개`,
  noGroup: '묶음 없음',
  colVerdict: '판정',
  colPhase: '단계',
  colNote: '뜻',
  colGoes: '가는 곳',
  colHuman: '사람에게',
  common: '공통',
  yes: '예',
  no: '아니오',
  source: (title: string, at: string) => (at ? `${title} · ${at} 기준` : title),
} as const;

/** 진행 상세의 「규칙표 흐름」: 이 요청이 단계 순서의 어디에 있고, 단계마다 어떤 판정으로 어디로 갔는지. */
export const RUN_RULES = {
  heading: '규칙표 흐름',
  intro:
    '이 요청이 단계 순서의 어디에 있는지, 지난 단계와 지금 단계마다 어떤 판정으로 어디로 갔는지 규칙표의 그 줄과 함께 보여 줍니다.',
  loading: '규칙표 불러오는 중.',
  failed: '규칙표를 불러오지 못했습니다',
  noCard: '이 진행은 규칙표가 붙은 순서표의 카드가 아니어서 흐름을 그리지 않습니다.',
  flowAria: '단계 순서와 이 요청의 위치',
  status: {
    done: '지남',
    current: '지금',
    skipped: '건너뜀',
    failed: '실패',
    pending: '남음',
  },
  colPhase: '단계',
  colStatus: '상태',
  colVerdict: '판정',
  colRule: '규칙표 줄',
  colGoes: '규칙이 정한 갈 곳',
  colNext: '실제로 간 곳',
  attempt: (n: number) => `${n}회차`,
  /** 진행 목록 카드의 작은 단계 줄(components/run/RunMiniFlow.tsx). */
  miniAria: (title: string) => `${title} 단계 진행`,
  miniVerdict: '판정',
  /** 묶음 안 도우미 단계가 돌고 있을 때 붙이는 말(키는 순서표의 inbox.helper 값). */
  miniHelper: { fix: '구현 담당이 고치는 중', side: '곁가지 조사 중' } as Record<string, string>,
  miniNow: (phase: string, verdict: string, helperNote?: string) =>
    `지금: ${phase}${helperNote ? ` · ${helperNote}` : ''}${verdict ? ` · 마지막 판정 ${verdict}` : ''}`,
  waitingVerdict: '판정 기다리는 중',
  noVerdict: '판정 없음',
  goJump: (phase: string) => `${phase} 단계로 건너뜀`,
  goAsk: '사람에게 묻고 같은 단계에서 답을 기다림',
  goEnd: '남은 단계를 건너뛰고 끝냄',
  stillHere: '아직 이 단계',
  seeAll: '규칙 전체 보기',
} as const;

/** 팩 규칙표 글에 든 사람 이름은 화면에서 「사람」으로 읽는다(화면에 개인 이름을 쓰지 않음). */
const RULE_TEXT_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/훈기님께/g, '사람에게'],
  [/훈기님/g, '사람'],
];

export function ruleText(text: string): string {
  return RULE_TEXT_NAMES.reduce((s, [re, to]) => s.replace(re, to), text);
}
