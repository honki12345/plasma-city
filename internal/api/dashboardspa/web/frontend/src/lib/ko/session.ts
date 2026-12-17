// 세션 엿보기·대화 기록(SessionPeek, LiveSessionPeek, StructuredLivePeek, TranscriptBox,
// structured/*) 한국어 문구. 대화 기록 본문의 칸 이름(「요청:」「파일:」…)은 공유 패키지
// shared/src/structured-render.ts 안에 한국어로 직접 적혀 있다(그 패키지는 lib/ko를 못 읽음).

/** 담당 출력이 지시문을 흉내 낼 수 있다는 안내(lib/constants.ts PROMPT_INJECTION_NOTICE). */
export const PROMPT_INJECTION_NOTICE_KO =
  '담당이 만든 내용이라 잘못된 지시가 섞여 있을 수 있습니다.';

/** 대화 기록 말 주인(role) → 화면 글자. 모르는 값은 밑줄만 빈칸으로 바꿔 그대로. */
const ROLE: Record<string, string> = {
  user: '사용자',
  assistant: '담당',
  agent: '담당',
  system: '시스템',
  tool: '도구',
  tool_use: '도구 호출',
  tool_result: '도구 결과',
  result: '결과',
  final: '최종 답',
  thinking: '생각',
  unknown: '알 수 없음',
};

export function transcriptRoleLabel(role: string): string {
  return ROLE[role] ?? role.replace(/_/g, ' ');
}

/** 구조화 메시지 상태(status) → 화면 글자. */
const MESSAGE_STATUS: Record<string, string> = {
  final: '완료',
  partial: '일부',
  superseded: '대체됨',
  unknown: '알 수 없음',
};

export function messageStatusLabel(status: string): string {
  return MESSAGE_STATUS[status] ?? status;
}

/** 실시간 연결 표시(streamBadge). 키는 연결 상태값(영어 그대로). */
export const STREAM_BADGE = {
  open: '실시간',
  connecting: '연결 중',
  closed: '끊김',
  degraded: '불안정',
  idle: '한 시점',
} as const;

export const SESSION_PEEK = {
  fetching: '대화 기록 불러오는 중.',
  noTurns: '이 세션에는 아직 주고받은 말이 없습니다.',
  truncatedBefore:
    '말 일부가 한 번 길이 또는 전체 길이 한도에서 잘렸습니다. 전체 대화 기록은 터미널에서 ',
  truncatedAfter: ' 명령으로 보세요.',
  streamTitle: (label: string) => `세션 스트림: ${label}`,
  turnCount: (n: number) => `말 ${n}개`,
  charCount: (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}자`,
  captured: (rel: string) => `받은 때 ${rel}`,
  noStructured: '구조화 대화 기록이 아직 없습니다.',
} as const;

/** 크게 보기 칸(TranscriptBox). */
export const TRANSCRIPT_BOX = {
  heading: '대화 기록',
  collapseAria: '대화 기록 접기',
  collapse: '접기 ×',
  expandAria: '대화 기록 크게 보기',
  expand: '크게 보기 ⤢',
} as const;

/** 구조화 대화 기록(structured/StructuredTranscript.tsx)의 블록 제목. */
export const STRUCTURED = {
  historyKind: '기록',
  historyLabel: '구조화 세션',
  historyEmpty: '구조화 기록',
  userKind: '사용자',
  promptLabel: '요청',
  systemKind: '시스템',
  eventLabel: '사건',
  toolKind: '도구',
  toolFallback: '도구',
  result: '결과',
  errorResult: '오류 결과',
  imageKind: '그림',
  imageLabel: '블록',
  imageFallback: '그림',
  interactionKind: '응답 요청',
  pendingLabel: '대기',
  thinking: '[생각]',
  thinkingWith: (text: string) => `[생각] ${text}`,
} as const;
