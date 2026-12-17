// 활동 화면(routes/Activity.tsx) 한국어 문구.
// 사건 종류 이름(session.crashed 같은 키)은 데이터라 그대로 보인다.

import { COMMON, NAV } from './common';

type ActivityModeKey = 'all' | 'events' | 'deploys' | 'commits';
type SignalKey = 'all' | 'attention' | 'watch' | 'event';
type EventWindowKey = '1h' | '24h' | '7d';

const MODE_LABEL: Record<ActivityModeKey, string> = {
  all: '전체',
  events: '사건',
  deploys: '배포',
  commits: '커밋',
};

const SIGNAL_LABEL: Record<SignalKey, string> = {
  all: '모든 신호',
  attention: '살필 것',
  watch: '지켜볼 것',
  event: '사건',
};

const EVENT_WINDOW_LABEL: Record<EventWindowKey, string> = {
  '1h': '최근 1시간',
  '24h': '최근 24시간',
  '7d': '최근 7일',
};

/** 배포 상태값 → 화면 글자. 모르는 값은 그대로. */
const DEPLOY_STATUS: Record<string, string> = {
  ok: '성공',
  failed: '실패',
  'in-progress': '진행 중',
  unknown: '알 수 없음',
};

/** Git 커밋 보기 이름 → 화면 글자. 모르는 값은 그대로. */
const GIT_VIEW: Record<string, string> = {
  'recent-main': '최근 · 기본 브랜치',
  'recent-all': '최근 · 모든 브랜치',
  today: '오늘',
  'this-week': '이번 주',
};

export const ACTIVITY = {
  title: NAV.activity,
  refresh: COMMON.refresh,
  refreshing: COMMON.refreshing,
  modesAria: '활동 보기',
  modeLabel: (mode: ActivityModeKey): string => MODE_LABEL[mode],
  signalLabel: (signal: SignalKey): string => SIGNAL_LABEL[signal],
  eventWindowLabel: (window: EventWindowKey): string => EVENT_WINDOW_LABEL[window],
  deployStatusLabel: (status: string): string => DEPLOY_STATUS[status] ?? status,
  gitViewLabel: (view: string): string => GIT_VIEW[view] ?? view,

  // 요약 줄
  synopsisEventsOfType: (type: string) => `${type} 종류만 거른 관리자 사건.`,
  synopsisEvents: '지금 도시의 관리자 사건 기록.',
  synopsisDeploys: '대시보드 쪽 프로젝트 기록에서 읽은 배포 기록.',
  synopsisCommits: '이 컴퓨터의 프로젝트 저장소에서 읽은 최근 Git 커밋.',
  synopsisAll: '관리자 사건, 배포 기록, 최근 프로젝트 커밋.',

  // 거름
  filterWindow: '사건 기간',
  filterType: '사건 종류',
  filterTypePlaceholder: (example: string) => `예: ${example}`,
  filterActor: '사건 주체',
  filterActorPlaceholder: (example: string) => `예: ${example}`,
  filterSignal: '신호 세기',
  filterSearch: '활동 찾기',
  filterSearchPlaceholder: '주체, 대상, 내용',

  // 공통 표 머리
  colTime: '시각',
  colDetail: '내용',

  // 관리자 사건
  eventsTitle: '관리자 사건',
  eventsCount: (n: number) => `사건 ${n}개`,
  eventsUnavailable: (error: string) => `사건 기록 불러오지 못함: ${error}.`,
  eventsIncomplete: '사건 기록 일부만 불러옴',
  colSignal: '신호',
  colType: '종류',
  colEventSubject: '대상',
  eventsReading: '관리자 사건 읽는 중',
  eventsUnavailableShort: '사건 기록 불러오지 못함.',
  eventsNoMatch: '이 거름에 맞는 관리자 사건이 없습니다.',
  eventsNone: '이 기간에는 관리자 사건이 없습니다.',
  eventsFetchFailed: '사건 기록 불러오지 못함',

  // 배포
  deploysTitle: '배포 기록',
  deploysFailedMarker: '실패 표시 남아 있음',
  deploysUnavailable: (error: string) => `배포 기록 불러오지 못함: ${error}.`,
  colStatus: '상태',
  deploysReading: '배포 기록 읽는 중',
  deploysNone: '이 기간에는 배포 기록이 없습니다.',
  deploysFetchFailed: '배포 기록 불러오지 못함',

  // Git 커밋
  commitsTitle: 'Git 커밋',
  commitsUnavailable: (error: string) => `Git 커밋 불러오지 못함: ${error}.`,
  colCommit: '커밋',
  colAuthor: '작성자',
  colCommitSubject: '제목',
  commitsReading: 'Git 커밋 읽는 중',
  commitsNone: '이 기간에는 커밋이 없습니다.',
  commitsFetchFailed: 'Git 커밋 불러오지 못함',
} as const;
