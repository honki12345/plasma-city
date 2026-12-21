// 메일 화면(routes/Mail.tsx, components/mail/*) 한국어 문구.
// 용어는 lib/ko/README.md 용어표를 따른다.

import { stripMailSubjectPrefixes } from '../mailSubject';
import { COMMON, NAV } from './common';

type MailBoxKey = 'inbox' | 'archived' | 'sent';
type MailWindowKey = '24h' | '7d' | 'all';
type MailActionKey = 'archive' | 'read' | 'reply' | 'unread';

/** 메일함 이름(왼쪽 메일함 목록). 받은 메일 = 보관하지 않은 받은 메일 전부(Gmail 받은편지함과 같은 뜻). */
const BOX_LABEL: Record<MailBoxKey, string> = {
  inbox: '받은 메일',
  archived: '보관함',
  sent: '보낸 메일',
};

/** 요약 줄에서 쓰는 메일함 이름. */
const BOX_NOUN: Record<MailBoxKey, string> = {
  inbox: '받은 메일',
  archived: '보관함',
  sent: '보낸 메일',
};

const WINDOW_LABEL: Record<MailWindowKey, string> = {
  '24h': '최근 24시간',
  '7d': '최근 7일',
  all: '전체 기간',
};

/** 「나의 받은 메일」 대신 「내 받은 메일」, 담당은 「mayor의 받은 메일」. */
function ownerOf(alias: string): string {
  return alias === '나' ? '내' : `${alias}의`;
}

const ACTION_FAILED: Record<MailActionKey, string> = {
  read: '읽음 표시 실패',
  unread: '안 읽음 표시 실패',
  archive: '보관 실패',
  reply: '답장 실패',
};

export const MAIL = {
  /** 메일 글 속 카드 번호 링크의 설명. */
  openCard: (id: string) => `카드 ${id} 열기`,
  /** 도시 관리 프로그램 controller(자동 점검 order가 보낸 메일)의 표시 이름 — 담당처럼 영어 이름 그대로. */
  controllerSender: 'controller',
  /** controller에 마우스를 올리면 보이는 설명. */
  controllerHint: '도시 관리 프로그램(원래 있는 자동 점검) — AI 담당이 아님',
  /** 받는 사람이 운영자 메일함("human")일 때 표시 이름. */
  operatorRecipient: '나',
  title: NAV.mail,
  boxLabel: (box: MailBoxKey): string => BOX_LABEL[box],

  // 위쪽 단추
  compose: '새 메일',
  composeTitle: '새 메일 쓰기(내 이름으로 보냄) · 단축키 C',
  composeSwitchBack: '내 메일함으로 돌아와야 새 메일을 쓸 수 있음',
  refresh: COMMON.refresh,
  refreshing: COMMON.refreshing,

  // 찾기·거름
  searchPlaceholder: '보낸 사람, 제목, 저장소로 메일 찾기',
  searchAria: '메일 찾기',
  /** 메일함 고르기(왼쪽 목록)의 이름. */
  boxNav: '메일함',
  /** 받은 메일 옆 숫자의 설명. */
  boxUnreadCount: (n: number) => `안 읽음 ${n}개`,
  /** 목록 위 켜고 끄는 스위치(받은 메일에서만). 둘 다 켜면 두 조건에 모두 맞는 메일만 남는다. */
  unreadOnly: '안 읽은 메일만',
  unreadOnlyTitle: '켜면 안 읽은 메일만 보입니다. 다시 누르면 꺼집니다.',
  /**
   * 예전 「답할 메일」 기준(ca-zhfyql C안): 안 읽은 메일 중 같은 대화에 아직 답장하지 않은 것.
   * 답을 기다리는 결정·질문 메일(사람 관문이 열림)은 읽음이어도 남는다(ca-wqgjg1).
   */
  answerOnly: '답할 메일만',
  answerOnlyTitle:
    '켜면 아직 답장하지 않은 메일만 보입니다. 안 읽은 메일과, 읽었어도 답을 기다리는 결정·질문 메일이 남습니다. 답장하거나 결정이 끝나면 빠집니다. 다시 누르면 꺼집니다.',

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
  /** 「안 읽은 메일만」을 켰는데 안 읽은 메일이 없을 때. */
  noneUnread: '안 읽은 메일이 없습니다. 「안 읽은 메일만」을 끄면 받은 메일이 모두 보입니다.',
  /** 「답할 메일만」을 켰는데 답할 메일이 없을 때(「안 읽은 메일만」을 함께 켰으면 둘 다 끄라고). */
  noneToAnswer: (bothOn: boolean) =>
    bothOn
      ? '답할 메일이 없습니다. 「안 읽은 메일만」·「답할 메일만」을 끄면 받은 메일이 모두 보입니다.'
      : '답할 메일이 없습니다. 「답할 메일만」을 끄면 받은 메일이 모두 보입니다.',
  /** 보관함 맨 위 안내. */
  archivedNotice: '보관한 메일입니다 — 읽기만 할 수 있고, 보관은 되돌릴 수 없어요.',
  boxEmpty: (box: MailBoxKey, alias: string) =>
    `${ownerOf(alias)} ${BOX_NOUN[box]}이 비어 있습니다.`,
  perProjectEmpty: '이 저장소에는 메일이 없습니다.',

  // 요약 줄
  synopsisEmpty: (box: MailBoxKey, alias: string) =>
    `${ownerOf(alias)} ${BOX_NOUN[box]}이 비어 있습니다.`,
  /** 받은 메일의 요약 줄 = 위 메뉴 「메일」 숫자와 같은 안 읽음 개수. */
  synopsisInboxUnread: (unread: number) => `안 읽음 ${unread}개.`,
  synopsisInboxNoneUnread: '안 읽은 메일 없음.',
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
  markReadTitle: '읽음 표시 · 단축키 U',
  markUnreadTitle: '안 읽음 표시 · 단축키 U',
  bulkFailed: (read: boolean) => (read ? '한꺼번에 읽음 표시 실패' : '한꺼번에 안 읽음 표시 실패'),
  /** 「모두 고르기」 옆: 끝 메일만 고르기(ca-9tahz5 B안). 대화 한 줄은 맨 끝 메일 머리말로 본다. */
  selectClosing: (n: number) => `[완료]·[닫음]만 고르기 ${n}`,
  selectClosingAria: '[완료]·[닫음] 메일만 고르기',
  selectClosingTitle: '끝난 메일([완료]·[닫음])만 고릅니다 · 대화는 맨 끝 메일의 머리말로 봅니다',
  /** 「읽음 표시」 옆: 고른 메일 묶어서 보관. 보관은 되돌릴 수 없어 한 번 더 확인한다. */
  bulkArchive: '보관',
  bulkArchiveTitle: '고른 메일을 보관함으로 옮깁니다 · 되돌릴 수 없어 한 번 더 확인합니다',
  bulkArchiveConfirm: (n: number) => `고른 ${n}개를 보관할까요? 되돌릴 수 없어요.`,
  bulkArchiveConfirmYes: '보관 확인',
  bulkArchiveCancel: '취소',
  bulkArchiving: '보관하는 중',
  bulkArchiveFailed: '한꺼번에 보관 실패',

  // 대화 창
  threadTitle: '대화',
  threadCaption: (alias: string, n: number) =>
    alias === '나' ? `내 메일함 · 메일 ${n}개` : `${alias} 메일함 · 메일 ${n}개`,
  loadingThread: '대화 불러오는 중',
  threadFailed: '대화 불러오기 실패',
  archive: '보관',
  archiveTitle: '보관 · 단축키 A · 보관함으로 옮기면 되돌릴 수 없어요',
  archiving: '보관하는 중',
  reply: '답장',
  replying: '답장 보내는 중',
  replySend: '답장 보내기',
  replySendTitle: '답장 보내기 · 단축키 ⌘Enter(윈도 Ctrl+Enter)',
  replyMarkReadFailed: '답장은 보냈지만 원래 메일 읽음 표시는 실패했습니다.',
  threadHistory: '주고받은 메일',
  /** 목록 한 줄(스레드)에 든 메일 개수. */
  threadCount: (n: number) => `메일 ${n}통`,
  /** 접힌 메일 한 줄을 누르면 펼침 / 펼친 메일 머리를 누르면 접힘. */
  expandMessage: (from: string) => `${from} 메일 펼치기`,
  collapseMessage: (from: string) => `${from} 메일 접기`,
  expandAll: '모두 펼치기',
  collapseAll: '모두 접기',
  /** 펼친 메일 머리 오른쪽 버튼(Gmail식 대화 보기). */
  replyToMessage: '답장',
  replyToMessageAria: (from: string) => `${from} 메일에 답장 쓰기`,
  collapseShort: '접기 ▴',
  /** 펼친 메일 이름 아래 「받는 사람」 줄. */
  toLine: '받는 사람:',
  /** 맨 위 최신 메일 바로 아래 답장 칸. */
  replySlot: '답장 쓰기',
  /** 「모두 펼치기」 옆 크게 보기 창(세션 화면 대화 기록 크게 보기와 같은 모양). */
  bigView: '크게 보기 ⤢',
  bigViewAria: '메일 스레드 크게 보기',
  bigViewHeading: '메일 스레드',
  bigViewClose: '접기 ×',
  bigViewCloseAria: '메일 스레드 크게 보기 닫기',
  /** 접힌 줄의 첫 줄이 비었을 때(그림만 있는 메일 등). */
  noPreview: '(내용 없음)',
  /** 접힌 줄에 붙는 첨부 그림 표시. */
  imageCount: (n: number) => `그림 ${n}`,
  /** 스레드 위 「어느 카드 건」 한 줄. */
  threadCard: '카드',
  threadCardOpen: (id: string) => `카드 ${id} 상세 열기`,
  archivedBadge: '보관됨',
  sidePanel: '열어 본 메일',
  /** 목록과 열어 본 메일 사이 구분선(끌어서 폭 조절). */
  panelResize: '열어 본 메일 폭 조절',
  panelResizeTitle: '끌어서 폭 조절 · 두 번 누르면 처음 폭 · ←→ 키로도 조절',
  closePanel: '메일 닫기',
  closePanelTitle: '메일 닫기 · 단축키 Esc',
  actionFailed: (action: MailActionKey): string => ACTION_FAILED[action],
} as const;

/** 새 메일 창(components/mail/ComposeModal.tsx). */
export const MAIL_COMPOSE = {
  title: '새 메일',
  forwardTitle: '전달',
  /** 제목 칸이 비었을 때 보이는 안내. */
  subjectAuto: '비워 두면 본문을 보고 자동으로 지어요',
  caption: '내 이름으로 보냅니다. 다른 담당 메일함을 보고 있어도 보낸 사람은 바뀌지 않습니다.',
  cancel: COMMON.cancel,
  send: COMMON.send,
  sendTitle: '보내기 · 단축키 ⌘Enter(윈도 Ctrl+Enter)',
  sending: '보내는 중',
  from: '보낸 사람',
  fromReadingAs: (operator: string) =>
    `${operator} (다른 담당 메일함을 보고 있어도 보낸 사람은 그대로)`,
  to: '받는 사람',
  recipients: '받을 담당',
  /** 「받는 사람」 칸 끝의 버튼 — 누르면 담당 목록이 작게 펼쳐진다(ca-oh1ip3 A안). */
  addRecipient: '＋ 담당 추가',
  addRecipientTitle: '받을 담당 더 고르기 · 목록에 없는 이름도 여기서 입력',
  removeRecipient: (name: string) => `받는 사람에서 빼기: ${name}`,
  recipientPicker: '받을 담당 고르기',
  recipientOptions: '고를 수 있는 담당',
  allPicked: '모든 담당을 골랐습니다',
  noMatch: '맞는 담당이 없습니다 · 엔터로 친 이름 그대로 추가',
  toInput: '목록에 없는 이름 직접 입력',
  toPlaceholder: '목록에 없으면 이름 입력 · 엔터로 추가',
  /** 일부에게만 갔을 때 어디로 갔고 어디가 실패했는지. */
  partialResult: (sent: ReadonlyArray<string>, failed: ReadonlyArray<string>) =>
    ` · 보냄: ${sent.length > 0 ? sent.join(', ') : '없음'} · 실패: ${failed.join(', ')}`,
  subject: '제목',
  body: '본문',
  readingAsWarning: (alias: string) =>
    `${alias} 메일함을 보는 중. 이 창에서 보내는 메일은 늘 내 이름으로 나갑니다.`,
  sendFailed: '보내기 실패',
} as const;

/** 메일 사진 첨부(components/mail/AttachmentDrop.tsx). */
export const MAIL_ATTACH = {
  pick: '사진 첨부',
  hint: '사진을 끌어다 놓거나 붙여넣기(⌘V)해도 됩니다',
  dropHere: '여기에 놓으면 첨부됩니다',
  uploading: '올리는 중…',
  onlyImages: '사진 파일만 첨부할 수 있습니다',
  uploadFailed: '사진 올리기 실패',
  listLabel: '첨부한 사진',
  remove: '빼기',
  removeLabel: (name: string) => `첨부 빼기: ${name}`,
  inMail: '첨부 사진',
  /** 메일 안 미리보기를 누르면 여는 크게 보기 창(components/mail/ImageLightbox.tsx). */
  openViewer: (name: string) => `사진 크게 보기: ${name}`,
  viewerHeading: '첨부 사진 크게 보기',
  viewerPosition: (n: number, total: number) => `${n} / ${total}`,
  openOriginal: '새 탭에서 원본 열기 ↗',
  viewerClose: '닫기 × (Esc)',
  viewerCloseAria: '사진 크게 보기 닫기',
  viewerPrev: '이전 사진(←)',
  viewerNext: '다음 사진(→)',
} as const;

/** 쓰던 메일 보존(lib/mailDrafts.ts). */
export const MAIL_DRAFT = {
  restored: '쓰던 내용을 불러왔습니다',
  discard: '쓰던 내용 지우기',
} as const;

/** 메일 전달(routes/Mail.tsx → ComposeModal). */
export const MAIL_FORWARD = {
  button: '전달',
  /** 앞의 Re:·전달: 머리말을 모두 떼고 「전달: 」 하나만 붙인다(「전달: Re: 전달: X」처럼 쌓이지 않게). */
  subject: (subject: string) => `전달: ${stripMailSubjectPrefixes(subject)}`,
  header: '---------- 전달한 메일 ----------',
  from: (who: string) => `보낸 사람: ${who}`,
  to: (who: string) => `받는 사람: ${who}`,
  at: (when: string) => `날짜: ${when}`,
  subjectLine: (subject: string) => `제목: ${subject}`,
} as const;

/** 결정 메일 답 버튼(components/mail/ReplyButtons.tsx · 2026-12-18 B안). */
export const MAIL_REPLY_BUTTONS = {
  region: '버튼으로 답하기',
  title: '버튼으로 답하기 — 누르면 한 번 확인한 뒤 그 글자로 답장합니다',
  choices: '물어본 안',
  quick: '자주 쓰는 답',
  recommended: '★추천',
  confirmRegion: '답장 확인',
  confirm: (reply: string) => `「${reply}」(으)로 답장할까요?`,
  send: '이대로 답장',
  sending: '답장 보내는 중',
  cancel: COMMON.cancel,
} as const;

/** 요청마다 보고서 한 편(components/mail/RequestReport.tsx · 2026-12-21 안 2 · ca-fhac1n). */
export const MAIL_REPORT = {
  region: '요청 보고서',
  firstVersion: '처음 쓴 판',
  rewritten: (v: number) => `${v}번째로 고쳐 씀`,
  changedCount: (n: number) => (n === 0 ? '바뀐 곳 없음' : `바뀐 곳 ${n}군데`),
  changedTag: '+ 이번에 바뀜',
  choices: '고를 안',
  recommended: '★추천',
  images: '그림',
  imageOpen: '누르면 크게 봅니다',
  imageAlt: (n: number) => `그림 ${n}`,
  replyRegion: '답장',
  mailRegion: '주고받은 메일',
  /** 「원문」 칸을 접어 둔 줄(누르면 펼침). */
  originalShow: '원문 보기',
} as const;

type MailPriorityKey = 'urgent' | 'high' | 'normal' | 'low';

const PRIORITY_LABEL: Record<MailPriorityKey, string> = {
  urgent: '긴급',
  high: '높음',
  normal: '보통',
  low: '낮음',
};

/** 대화 긴급도(components/mail/MailPriority.tsx · plasmacity ca-b69dn). */
export const MAIL_PRIORITY = {
  label: (p: MailPriorityKey) => PRIORITY_LABEL[p],
  field: '긴급도',
  change: '긴급도 바꾸기…',
  buttonTitle: (p: MailPriorityKey) => `긴급도: ${PRIORITY_LABEL[p]} — 눌러서 바꾸기 (P)`,
  menuLabel: '긴급도 메뉴',
  appliesTo: (n: number) => `이 대화 ${n}통과 앞으로 올 답장에 같이 적용`,
  scope: (n: number) => `이 대화 ${n}통 · 앞으로 올 답장에도`,
  scopeNote: '갈라진 카드의 메일에는 넘어가지 않습니다',
  moved: (p: MailPriorityKey, n: number) => `${PRIORITY_LABEL[p]}으로 바꿨습니다 · 이 대화 ${n}통`,
  undo: '되돌리기',
  undone: '되돌렸습니다',
  failed: '긴급도를 바꾸지 못했습니다',
  view: '보기',
  viewByPriority: '긴급도로 묶기',
  viewByTime: '시간순',
  band: (p: MailPriorityKey) => PRIORITY_LABEL[p],
} as const;

/** 대화 주제 태그(components/mail/MailTags.tsx · plasmacity ca-b69dn). */
export const MAIL_TAGS = {
  field: '태그',
  add: '＋ 태그',
  addTitle: '태그 달기 (L)',
  pickerLabel: '태그 고르기',
  search: '태그 찾기 또는 새로 만들기…',
  create: (name: string) => `새 태그 만들기: 「${name}」`,
  none: '아직 태그가 없습니다',
  remove: (t: string) => `태그 떼기: ${t}`,
  filterBy: (t: string) => `「${t}」 태그 메일만 보기`,
  filter: '태그',
  clearFilter: '태그 거르기 풀기',
  auto: '자동으로 붙은 태그',
  failed: '태그를 바꾸지 못했습니다',
  tooMany: '태그는 한 대화에 12개까지 달 수 있습니다',
  rule: '태그는 공백 빼고 8자까지, 한글·영문·숫자·띄어쓰기·하이픈(-)만 쓸 수 있습니다',
  composeHint: '비워 두면 보통 · 보낸 뒤 주제 태그가 자동으로 붙습니다',
} as const;
