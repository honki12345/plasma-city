// 살필 것(알림) 패널·메뉴 배지·알림 항목의 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다. 시간 조각(3h, 8m)은 attention/elapsed.ts가 만든다.

export const ATTENTION = {
  // 패널·배지
  panelTitle: '내 차례',
  moreIn: (count: number, domain: string) => `${domain} ${count}개 더`,
  severityWord: { attention: '살필 것', watch: '지켜볼 것' } as Record<string, string>,
  navBadgeLabel: (domain: string, severityWord: string, total: number) =>
    `${domain}: ${severityWord} ${total}개`,

  // 담당 — 내 차례 이유와 할 일
  agentReason: {
    'awaiting-input': '입력 기다림',
    errored: '오류',
    'rate-limited': '사용 한도',
    stalled: '멈춤',
  },
  agentAction: {
    respond: '질문에 답하세요.',
    reset: '담당을 다시 시작하세요.',
    nudge: '재촉해서 다시 움직이게 하세요.',
  },

  // 카드 — 살필 이유(제목 뒤에 붙는 낱말)
  beadReason: {
    escalated: '도움 요청',
    stalled: '멈춤',
    'waiting-human': '기다림',
    'ready-unclaimed': '맡은 담당 없음',
  },
  // 줄 제목: 카드 번호 옆에 카드 제목 앞부분, 끝에 이유 낱말. 제목이 비면 번호와 이유만.
  beadRowTitle: (id: string, title: string, reason: string) =>
    title.length > 0 ? `${id} ${title} · ${reason}` : `${id} ${reason}`,
  beadEscalated: '도움 요청 올라옴',
  beadOpenedAgo: (age: string) => `${age} 전에 열림`,
  beadActiveAgo: (age: string) => `${age} 전 활동`,
  beadWaitingOn: (who: string) => `${who} 기다리는 중`,
  beadWaitingOnFor: (who: string, age: string) => `${who} ${age}째 기다리는 중`,
  beadStalled: (detail: string) => `멈춤 · ${detail}`,
  beadStalledFor: (age: string, detail: string) => `${age}째 멈춤 · ${detail}`,
  beadNoAssignee: '담당 없음',
  beadNoLiveSession: (assignee: string) => `${assignee}의 살아 있는 세션 없음`,
  beadSessionEnded: '세션 끝남',
  beadSessionState: (state: string) => `세션 ${state}`,
  beadNoActivityFor: (age: string) => `${age}째 활동 없음`,
  // 요청 카드·워크플로 뿌리·부모 카드는 일하는 단계(하위) 카드를 보고 말한다.
  // where = beadStepLabel(단계 카드 제목) 또는 beadChildLabel(하위 카드 번호)
  beadStepLabel: (title: string) => `${title} 단계`,
  beadChildLabel: (id: string) => `하위 카드 ${id}`,
  beadStepNoAssignee: (where: string) => `${where} · 맡은 담당 없음`,
  beadStepDetail: (where: string, detail: string) => `${where} · ${detail}`,
  beadStepWaitingOn: (where: string, who: string) => `${where} · ${who} 기다리는 중`,
  beadStepWaitingOnFor: (where: string, who: string, age: string) =>
    `${where} · ${who} ${age}째 기다리는 중`,
  beadWorkflowEnded: '순서표 끝남 · 카드 열린 채',
  beadMailReplyFrom: (who: string) => `${who} 메일 답`,
  waitingHuman: '사람',
  waitingExternal: '외부',

  // 진행
  runDataUnavailable: '진행 자료 불러오지 못함',
  runListIncomplete: '진행 목록 일부만 받음',
  runHealthUnavailable: (title: string) => `${title} 상태 불러오지 못함`,
  runBlocked: (title: string) => `${title} 막힘`,

  // 담당
  agentDataUnavailable: '담당 자료 불러오지 못함',
  agentListIncomplete: '담당 목록 일부만 받음',
  agentPendingUnavailable: '담당 대기 상태 불러오지 못함',

  // 카드
  beadDataUnavailable: '카드 자료 불러오지 못함',
  beadListIncomplete: '카드 목록 일부만 받음',
  decisionQueueUnavailable: '승인 대기 카드함 불러오지 못함',
  escalationQueueUnavailable: '도움 요청 카드함 불러오지 못함',

  // 메일
  mailDataUnavailable: '메일 자료 불러오지 못함',
  mailListIncomplete: '메일 목록 일부만 받음',
  mailFrom: (from: string) => `보낸 이 ${from}`,
  mailFromUnreadFor: (from: string, age: string) => `보낸 이 ${from} · ${age}째 안 읽음`,

  // 활동
  deployDataUnavailable: '배포 자료 불러오지 못함',
  eventStreamDegraded: '사건 연결 불안정',
  eventHistoryUnavailable: '사건 기록 불러오지 못함',
  eventHistoryIncomplete: '사건 기록 일부만 받음',
  deployFailedMarker: '배포 실패 표시가 남아 있음',
  deployFailed: '배포 실패',
  deployInProgress: '배포 중',

  // 상태
  dashboardHealthUnavailable: '대시보드 상태 불러오지 못함',
  doltTrendUnavailable: 'Dolt 저장 공간 추이 불러오지 못함',
  supervisorUnreachable: 'supervisor 연결 안 됨',
  supervisorStatus: (status: string) => `supervisor 상태 ${status}`,
  supervisorCityMissing: 'supervisor 응답에 도시 없음',
  supervisorCityMissingDetail: 'supervisor 상태 응답에 도시 이름이 빠져 있습니다',
  supervisorVersionMissing: 'supervisor 응답에 판 번호 없음',
  supervisorVersionMissingDetail: 'supervisor 상태 응답에 판 번호가 빠져 있습니다',
  dashboardJustRestarted: '대시보드 프로세스가 막 다시 시작됨',
  uptimeSeconds: (sec: number) => `켜진 지 ${sec}초`,
  dashboardRssHigh: '대시보드 RSS 높음',
  dashboardRssElevated: '대시보드 RSS 올라감',
  dashboardHeapHigh: '대시보드 힙 메모리 높음',
  dashboardHeapElevated: '대시보드 힙 메모리 올라감',
  hostMemoryCritical: '컴퓨터 메모리 위험',
  hostMemoryLow: '컴퓨터 메모리 부족',
  memoryFree: (pct: number) => `${pct}% 남음`,
  hostLoadHigh: '컴퓨터 부하 높음',
  hostLoadElevated: '컴퓨터 부하 올라감',
  loadAcross: (load: string, cpus: number) => `CPU ${cpus}개에 부하 ${load}`,

  // 불러오기 실패 기본 문구(서버가 이유를 주지 않을 때)
  fallback: {
    agentPending: '담당 대기 상태 불러오지 못함',
    agentList: '담당 목록 불러오지 못함',
    city: '도시 불러오지 못함',
    beadList: '카드 목록 불러오지 못함',
    decisionQueue: '승인 대기 카드함 불러오지 못함',
    escalationQueue: '도움 요청 카드함 불러오지 못함',
    mailList: '메일 목록 불러오지 못함',
    deployActivity: '배포 활동 불러오지 못함',
    eventHistory: '사건 기록 불러오지 못함',
    dashboardHealth: '대시보드 상태 불러오지 못함',
    supervisorHealth: 'supervisor 상태 불러오지 못함',
    doltTrend: 'Dolt 저장 공간 추이 불러오지 못함',
  },
} as const;
