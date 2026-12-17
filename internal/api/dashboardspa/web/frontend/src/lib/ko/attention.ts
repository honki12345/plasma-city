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

  // 기다림 줄 둘째 줄: 「<분류> · <무엇> — <어디> · <N분째>」 (attention/waitReason.ts가 분류)
  waitKind: {
    approve: '승인',
    decide: '결정',
    question: '질문',
    auto: '자동 대기',
    prereq: '먼저 할 일',
    other: '기다림',
  } as Record<string, string>,
  // 규칙 팩 판정 이름(rules/rules.toml) → 쉬운 말. 없는 이름은 판정 이름 그대로 보인다.
  waitVerdict: {
    핫픽스승인: '핫픽스 병합 승인',
    핫픽스병합: '핫픽스 병합 승인',
    병합승인: '개발 브랜치 병합 승인',
    개발병합: '개발 브랜치 병합 승인',
    승인필요: '이 일을 해도 되는지 승인',
    범위초과: '작업 범위 늘리기 승인',
    시안선택: '시안 고르기',
    정책결정: '정책 정하기',
    한도초과: '반복 한도 넘음, 다음 방법 고르기',
    선택필요: '여럿 중 고르기',
    설계충돌: '서로 부딪히는 요구 정하기',
    데이터오류: '데이터 고칠 범위 정하기',
    로그없음: '다음 진단 방법 정하기',
    역병합충돌: '역병합 충돌 처리 정하기',
    입력부족: '요청 내용 더 알려 주기',
    저장소모름: '어느 저장소인지 알려 주기',
    재현권한: '재현할 권한 주기',
    권한없음: '권한 주기',
    작업차단: '사람만 풀 수 있는 막힘',
    자료없음: '자료 찾아 주기',
    전달불명: '요청이 갔는지 확인',
    규칙없음: '규칙에 없는 판정 확인',
  } as Record<string, string>,
  waitGateTimer: (at: string | undefined) =>
    at === undefined ? '시각 기다림' : `${at}에 다시 확인`,
  waitGatePr: (pr: string | undefined) =>
    pr === undefined ? 'PR 병합 기다림' : `PR ${pr} 병합 기다림`,
  waitGateRun: (run: string | undefined) =>
    run === undefined ? '자동 실행 끝나기 기다림' : `자동 실행 ${run} 끝나기 기다림`,
  waitPrereq: (id: string | undefined) => (id === undefined ? '다른 카드' : `${id} 먼저 끝나야 함`),
  waitLine: (kind: string, what: string, where: string | undefined, age: string | undefined) =>
    `${kind} · ${what}${where === undefined ? '' : ` — ${where}`}${age === undefined ? '' : ` · ${age}째`}`,
  waitOpenMail: '메일 열기',
  waitLong: '2시간 넘게 기다림',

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
