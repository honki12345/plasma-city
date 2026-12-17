// 메일 화면(routes/Mail.tsx, components/mail/*) 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다.

import { COMMON, NAV } from './common';

/** supervisor/mailWrites ReplyDelivery와 같은 모양(사전이 화면 코드를 가져오지 않게 따로 둠). */
export type ReplyDeliveryView =
  | { kind: 'checking' }
  | { kind: 'delivered'; session: string }
  | { kind: 'waking'; session: string }
  | { kind: 'sleeping'; session: string; reason: string }
  | { kind: 'no-session' }
  | { kind: 'unknown'; reason: string };

type MailBoxKey = 'inbox' | 'sent' | 'all';
type MailWindowKey = '24h' | '7d' | 'all';
type MailActionKey = 'archive' | 'read' | 'reply' | 'unread';

/** 메일함 이름(탭). */
const BOX_LABEL: Record<MailBoxKey, string> = {
  inbox: '받은 메일',
  sent: '보낸 메일',
  all: '전체',
};

/** 요약 줄에서 쓰는 메일함 이름. */
const BOX_NOUN: Record<MailBoxKey, string> = {
  inbox: '받은 메일',
  sent: '보낸 메일',
  all: '전체 메일',
};

const WINDOW_LABEL: Record<MailWindowKey, string> = {
  '24h': '최근 24시간',
  '7d': '최근 7일',
  all: '전체 기간',
};

const ACTION_FAILED: Record<MailActionKey, string> = {
  read: '읽음 표시 실패',
  unread: '안 읽음 표시 실패',
  archive: '보관 실패',
  reply: '답장 실패',
};

export const MAIL = {
  /** 자동 점검(order)이 보낸 메일의 보낸 이("controller") 표시 이름. */
  controllerSender: '도시 자동 점검',
  /** 받는 사람이 운영자 메일함("human")일 때 표시 이름. */
  operatorRecipient: '훈기님',
  title: NAV.mail,
  boxLabel: (box: MailBoxKey): string => BOX_LABEL[box],

  // 위쪽 단추
  compose: '새 메일',
  composeTitle: '새 메일 쓰기(운영자 이름으로 보냄)',
  composeSwitchBack: '운영자로 돌아와야 새 메일을 쓸 수 있음',
  refresh: COMMON.refresh,
  refreshing: COMMON.refreshing,

  // 찾기·거름
  searchPlaceholder: '보낸 사람, 제목, 저장소로 메일 찾기',
  searchAria: '메일 찾기',
  readStateLegend: '읽음 상태',
  chipUnread: '안 읽음',
  chipRead: '읽음',
  chipNeedsYou: '훈기님 차례',

  // 기간·개수
  window: '기간',
  windowAria: '메일 기간',
  windowLabel: (window: MailWindowKey): string => WINDOW_LABEL[window],
  history: '개수',
  historyAria: '메일 개수 한도',
  recent: (n: number) => `최근 ${n}개`,

  // 표
  colFrom: '보낸 사람',
  colSubject: '제목',
  colWhen: '시각',
  noMatch: '지금 찾기나 거름에 맞는 메일이 없습니다.',
  boxEmpty: (box: MailBoxKey, alias: string) => `${alias}의 ${BOX_NOUN[box]}이 비어 있습니다.`,
  perProjectEmpty: '이 저장소에는 메일이 없습니다.',

  // 요약 줄
  synopsisEmpty: (box: MailBoxKey, alias: string) => `${alias}의 ${BOX_NOUN[box]}이 비어 있습니다.`,
  synopsisInboxAllRead: (total: number) => `받은 메일 ${total}개, 모두 읽음.`,
  synopsisInboxNeedsYou: (total: number, needsYou: number, unread: number) =>
    `받은 메일 ${total}개, 안 읽음 ${unread}개 중 훈기님 차례 ${needsYou}개.`,
  synopsisInboxNoneNeedYou: (total: number, unread: number) =>
    `받은 메일 ${total}개, 안 읽음 ${unread}개, 훈기님 차례 없음.`,
  synopsisUnread: (box: MailBoxKey, total: number, unread: number) =>
    `${BOX_NOUN[box]} ${total}개, 안 읽음 ${unread}개.`,
  synopsisCount: (box: MailBoxKey, total: number) => `${BOX_NOUN[box]} ${total}개.`,

  // 한꺼번에 고르기
  bulkRegion: '메일 한꺼번에 고르기',
  selectAllAria: '메일 모두 고르기',
  selectAll: '모두 고르기',
  selected: (n: number) => `${n}개 고름`,
  selectMail: (subject: string) => `메일 고르기: ${subject}`,
  marking: '표시하는 중',
  markRead: '읽음 표시',
  markUnread: '안 읽음 표시',
  bulkFailed: (read: boolean) => (read ? '한꺼번에 읽음 표시 실패' : '한꺼번에 안 읽음 표시 실패'),

  // 대화 창
  threadTitle: '대화',
  threadCaption: (alias: string, n: number) => `보는 이름 ${alias} · 메일 ${n}개`,
  loadingThread: '대화 불러오는 중',
  threadFailed: '대화 불러오기 실패',
  archive: '보관',
  archiving: '보관하는 중',
  reply: '답장',
  replying: '답장 보내는 중',
  replySend: '답장 보내기',
  threadHistory: '주고받은 메일',
  sidePanel: '열어 본 메일',
  closePanel: '메일 닫기',
  /** 답장을 보낸 뒤 받는 담당에게 전달됐는지. */
  replyDelivery: (d: ReplyDeliveryView): string => {
    switch (d.kind) {
      case 'checking':
        return '답장을 보냈습니다. 받는 담당 상태 확인 중…';
      case 'delivered':
        return `담당에게 전달됨 — ${d.session} 깨어 있음, 다음 차례에 읽습니다.`;
      case 'waking':
        return `담당이 자고 있어 깨우는 중 — ${d.session}이(가) 깨어나면 바로 읽습니다.`;
      case 'sleeping':
        return `대기 중(담당 자는 중) — ${d.session}을(를) 깨우지 못했습니다: ${d.reason}`;
      case 'no-session':
        return '답장을 보냈습니다. 이 이름의 담당 세션이 지금 없어 받은 메일함에 남아 있습니다.';
      case 'unknown':
        return `답장을 보냈습니다. 담당 상태를 확인하지 못했습니다: ${d.reason}`;
    }
  },
  actionFailed: (action: MailActionKey): string => ACTION_FAILED[action],
} as const;

/** 새 메일 창(components/mail/ComposeModal.tsx). */
export const MAIL_COMPOSE = {
  title: '새 메일',
  caption: '운영자 이름으로 보냅니다. 보는 이름을 바꿔도 보낸 사람은 바뀌지 않습니다.',
  cancel: COMMON.cancel,
  send: COMMON.send,
  sending: '보내는 중',
  from: '보낸 사람',
  fromReadingAs: (operator: string) => `${operator} (보는 이름을 바꿔도 보낸 사람은 그대로)`,
  to: '받는 사람(별칭)',
  /** 예시는 실제 담당 별칭(데이터)이라 화면 코드에서 넘긴다. */
  toPlaceholder: (examples: string) => `예: ${examples}, …`,
  subject: '제목',
  body: '본문',
  readingAsWarning: (alias: string) =>
    `보는 이름 ${alias}. 이 창에서 보내는 메일은 보는 이름과 상관없이 늘 운영자 이름으로 나갑니다.`,
  sendFailed: '보내기 실패',
} as const;
