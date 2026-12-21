import { threadSubjectKey } from '../components/mail/ThreadConversation';

// 메일함 기본 순서(ca-q7a44b · 훈기님 A안): 「긴급도로 묶기」 묶음 안에서 제목 머리말 종류 → 시간.
// 답할 메일([결정]·[판단 요청])이 맨 위, [완료]는 맨 아래, 같은 종류는 최신이 위.
// 「Re:」·「답장:」 답장은 원래 머리말로 본다. 「시간」 머리를 누르면 이 순서 대신 순수 시간순.

/** 머리말 → 순위(작을수록 위). 표에 없는 머리말과 머리말 없는 메일은 OTHER_RANK. */
const KIND_RANK: Readonly<Record<string, number>> = {
  결정: 0,
  '판단 요청': 0,
  질문: 1,
  '문제 발견': 2,
  '조사 결과': 3,
  완료: 5,
};
const OTHER_RANK = 4;

/** 제목 앞 「[머리말]」(앞의 이모지·「Re:」는 건너뜀). 없으면 null. */
export function mailSubjectKind(subject: string): string | null {
  const s = threadSubjectKey(subject).replace(/^(?:\p{Extended_Pictographic}\uFE0F?\s*)+/u, '');
  const m = /^\[([^\]]+)\]/.exec(s);
  return m?.[1]?.trim() ?? null;
}

/** 끝 메일 머리말(ca-9tahz5 B안): 할 일이 끝났다는 알림이라 읽지 않고 묶어서 치워도 되는 메일. */
const CLOSING_KINDS: ReadonlySet<string> = new Set(['완료', '닫음']);

/** 제목 머리말이 [완료]·[닫음]인 끝 메일인가(「Re:」·이모지는 건너뜀). */
export function isClosingMail(subject: string): boolean {
  const kind = mailSubjectKind(subject);
  return kind !== null && CLOSING_KINDS.has(kind);
}

/** 머리말 종류의 순위: [결정]·[판단 요청] 0 → [질문] 1 → [문제 발견] 2 → [조사 결과] 3 → 그 밖 4 → [완료] 5. */
export function mailKindRank(subject: string): number {
  const kind = mailSubjectKind(subject);
  return kind === null ? OTHER_RANK : (KIND_RANK[kind] ?? OTHER_RANK);
}

/** 종류 순위 → 최신이 위. Array.prototype.sort 비교 함수. */
export function compareMailKindThenNewest(
  a: { subject: string; created_at: string },
  b: { subject: string; created_at: string },
): number {
  const byKind = mailKindRank(a.subject) - mailKindRank(b.subject);
  if (byKind !== 0) return byKind;
  return b.created_at.localeCompare(a.created_at);
}
