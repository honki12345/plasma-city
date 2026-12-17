// 상태(Health) 화면 한국어 문구. 용어는 lib/ko/README.md 용어표를 따른다.

const SUPERVISOR = '관리자(supervisor)';

/** 관리자(supervisor)가 보내는 상태값(ok 등) → 화면 글자. 모르는 값은 그대로. */
export function supervisorStatusLabel(status: string): string {
  return status === 'ok' ? '정상' : status;
}

/** Dolt 정비(gc) 결과값 → 화면 글자. 모르는 값은 그대로. */
const MAINTENANCE_STATUS: Record<string, string> = {
  success: '성공',
  failed: '실패',
  failure: '실패',
  error: '오류',
  running: '실행 중',
  skipped: '건너뜀',
};

export function maintenanceStatusLabel(status: string): string {
  return MAINTENANCE_STATUS[status] ?? status;
}

/** 초 단위 시간 → 짧은 한국어 표기(초·분·시간·일). */
export function formatHealthDuration(sec: number): string {
  if (sec < 60) return `${sec}초`;
  if (sec < 3600) return `${Math.round(sec / 60)}분`;
  if (sec < 86_400) return `${Math.round(sec / 3600)}시간`;
  const days = Math.floor(sec / 86_400);
  const hours = Math.round((sec % 86_400) / 3600);
  return hours > 0 ? `${days}일 ${hours}시간` : `${days}일`;
}

export const HEALTH = {
  title: '상태',
  readingSynopsis: `${SUPERVISOR}에서 상태 읽는 중.`,
  /** 값이 없거나 잘못된 측정값 자리에 보이는 글자. */
  unavailableMetric: '값 없음',

  sections: {
    supervisor: SUPERVISOR,
    host: '이 컴퓨터',
    admin: '대시보드 프로세스',
    toolVersions: '도구 버전',
    diagnostics: '진단',
    rigStores: '저장소 카드함',
    storeThresholds: '카드함 기준값',
    doltNoms: 'Dolt-noms 추이 · 24시간',
  },

  kv: {
    city: '도시',
    version: '버전',
    uptime: '켜진 시간',
    status: '상태',
    cpus: 'CPU 수',
    load: '부하 (1분, 5분, 15분)',
    memoryFree: '남은 메모리',
    hostUptime: '이 컴퓨터 켜진 시간',
    pid: 'PID',
    rss: 'RSS',
    heapUsed: '사용 중인 힙',
    node: '노드 버전',
    onDiskSize: '디스크 크기',
    liveRows: '살아 있는 행',
    mbPerRow: '행당 MB',
    lastMaintenance: '마지막 정비',
    lastMaintenanceAt: '마지막 정비 시각',
    storePath: '카드함 경로',
    open: '열림',
    ready: '준비됨',
    inProgress: '진행 중',
    doltServer: 'Dolt 서버',
  },

  notReportedBySupervisor: `${SUPERVISOR} 보고 없음`,
  notReported: '보고 없음',

  supervisorLoading: `${SUPERVISOR} 상태 불러오는 중.`,
  supervisorUnreachable: `${SUPERVISOR}에 연결할 수 없음. 대시보드는 그대로 열려 있지만 보이는 정보는 오래됨.`,
  hostLoading: '이 컴퓨터 상태 불러오는 중.',
  hostUnavailable: (error: string | null) =>
    `이 컴퓨터 상태 불러오지 못함${error ? `: ${error}` : ''}.`,
  adminLoading: '대시보드 프로세스 상태 불러오는 중.',
  adminUnavailable: (error: string | null) =>
    `대시보드 프로세스 상태 불러오지 못함${error ? `: ${error}` : ''}.`,

  doltNomsSamples: (n: number) => `표본 ${n}개`,
  doltNomsUnavailable: (reason: string) => `Dolt-noms 측정값 불러오지 못함: ${reason}.`,
  doltNomsNoSamples: '아직 표본 없음. 백엔드가 막 시작했고 다음 표본은 10분 안에 들어옵니다.',
  doltNomsReason: {
    storeHealthAbsent: `${SUPERVISOR}가 카드함 상태를 보고하지 않음. 회복되면 표본을 다시 모음`,
    sampleFailed: `${SUPERVISOR} 최근 상태 읽기 실패. 백엔드 로그를 확인하세요`,
  },
  trendAriaLabel: '24시간 Dolt-noms 크기 추이',
  trendMin: (size: string) => `최소 ${size}`,
  trendMax: (size: string) => `최대 ${size}`,

  tools: {
    loading: '도구 버전 불러오는 중.',
    unavailable: (error: string) => `도구 버전 불러오지 못함: ${error}.`,
    tool: '도구',
    installed: '설치된 버전',
    probeUnavailable: '확인 불가',
    fetchFailed: '이 컴퓨터의 도구 버전 불러오지 못함',
  },

  doltUsage: 'Dolt 사용량',
  beadsUsage: '카드 사용량',
  unavailableNote: (reason: string) => `표시할 수 없음: ${reason}.`,

  rigStores: {
    loading: '저장소 카드함 상태 불러오는 중.',
    unavailable: (reason: string) => `저장소 카드함 상태 불러오지 못함: ${reason}.`,
    meta: (ok: number, warn: number, down: number) => `정상 ${ok} · 경고 ${warn} · 문제 ${down}`,
    reason: {
      notSampledYet: '백엔드가 막 시작해 첫 표본을 모으는 중',
      rigListFailed: `${SUPERVISOR}의 저장소 목록을 읽지 못함`,
      fetchFailed: '대시보드 백엔드에 연결하지 못함',
    },
    noEndpoint: '주소 보고 없음',
    serverUp: (endpoint: string) => `켜짐 · ${endpoint}`,
    serverDown: (endpoint: string) => `꺼짐 · ${endpoint}`,
    serverUnknown: (endpoint: string) => `알 수 없음 · ${endpoint}`,
  },

  /** 캐시된 마지막 표본을 보여 줄 때의 오래됨 표시. */
  showingLastSample: (reason: string) => `마지막 표본 표시 중 · 새로 고침 실패: ${reason}.`,

  comparison: {
    unavailable: (reason: string) => `비교 불러오지 못함: ${reason}.`,
    setting: '설정',
    recommended: '권장',
    loaded: '현재 값',
    over: ' · 넘음',
    doltMbPerRow: 'Dolt 행당 MB 비율',
  },

  badge: {
    healthy: '정상',
    warnings: '경고',
    unreachable: '연결 안 됨',
    doltDown: 'Dolt 꺼짐',
    errors: '오류',
    attention: '살필 것',
    offline: '연결 끊김',
    telemetryUnavailable: '측정 불가',
    memoryCritical: '메모리 위험',
    memoryLow: '메모리 부족',
    loadHigh: '부하 높음',
  },

  errors: {
    noActiveCity: '도시가 정해지기 전에 상태 화면을 불러옴',
    hostHealthUnavailable: '이 컴퓨터 상태 불러오지 못함',
    supervisorHealthUnavailable: `${SUPERVISOR} 상태 불러오지 못함`,
    supervisorStatusUnavailable: `${SUPERVISOR} 상태 불러오지 못함`,
    supervisorStatusLoading: `${SUPERVISOR} 상태 불러오는 중`,
    supervisorStatusWarming: `${SUPERVISOR} 상태 표본 준비 중. 다음 백엔드 표본 뒤에 보입니다`,
    supervisorStatusReadFailed: `${SUPERVISOR} 최근 상태 읽기 실패. 백엔드 로그를 확인하세요`,
    storeHealthNotReported: `${SUPERVISOR}가 카드함 상태를 보고하지 않음`,
  },

  synopsis: {
    supervisorLoading: `${SUPERVISOR} 상태 불러오는 중.`,
    supervisor: (verb: string, uptime: string, city?: string) =>
      city !== undefined
        ? `${SUPERVISOR} ${verb} · ${city} · 켜진 시간 ${uptime}.`
        : `${SUPERVISOR} ${verb} · 켜진 시간 ${uptime}.`,
    supervisorUnreachable: `${SUPERVISOR} 연결 안 됨.`,
    hostUnavailable: '이 컴퓨터 상태 알 수 없음.',
    memoryUnavailable: '메모리 알 수 없음',
    memoryUsed: (pct: number) => `메모리 사용 ${pct}%`,
    compute: (cpus: number, load: string) => `CPU ${cpus}개 · 평균 부하 ${load}`,
    computeUnavailable: 'CPU·부하 알 수 없음',
    hostLine: (memory: string, compute: string) => `${memory} · ${compute}.`,
  },

  /** 남은 메모리 「8 GB / 16 GB」. */
  memoryFree: (free: string, total: string) => `${free} / ${total}`,
} as const;
