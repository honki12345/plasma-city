// 결정 메일 답 버튼(2026-12-18 훈기님 B안 · ca-7hno9).
//
// 사람에게 묻는 담당(plasma-city-rules card-thread.sh ask)이 선택지를 정해진 칸으로 질문과 함께 저장하고,
// 사람에게 보낸 메일 bead metadata 에 옮겨 둔다:
//   reply.buttons = {"choices":[{"label","note","reply","recommended"}…],"quick":[{"label","reply"}…]}
//   reply.gate    = 그 질문의 사람 관문(닫혔으면 버튼을 보이지 않는다)
// 대시보드는 메일 글을 읽어 짐작하지 않고 이 칸만 그대로 버튼으로 그린다. 누르면 reply 글자 그대로 답장한다.

export const REPLY_BUTTONS_META_KEY = 'reply.buttons';
export const REPLY_GATE_META_KEY = 'reply.gate';

export interface ReplyChoice {
  /** 버튼에 보이는 이름(「A」·「핫픽스 승인」). */
  label: string;
  /** 짧은 설명 한 줄(없으면 빈 글). */
  note: string;
  /** 누르면 보내는 답 글자. */
  reply: string;
  recommended: boolean;
}

export interface ReplyButtons {
  choices: ReplyChoice[];
  /** 어느 결정 메일에나 붙는 답(「보류」 등). */
  quick: ReplyChoice[];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toChoice(raw: unknown): ReplyChoice | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const label = text(r.label);
  const reply = text(r.reply) || label;
  if (label === '' || reply === '') return null;
  return { label, note: text(r.note), reply, recommended: r.recommended === true };
}

function list(raw: unknown): ReplyChoice[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ReplyChoice[] = [];
  for (const item of raw) {
    const c = toChoice(item);
    if (c === null || seen.has(c.reply)) continue;
    seen.add(c.reply);
    out.push(c);
  }
  return out;
}

/**
 * 메일 bead metadata 의 reply.buttons 를 읽는다. 없거나 모양이 틀리면 null(버튼 없음 — 지금처럼 글로 답장).
 */
export function parseReplyButtons(
  metadata: Readonly<Record<string, string>> | undefined | null,
): ReplyButtons | null {
  const raw = metadata?.[REPLY_BUTTONS_META_KEY];
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const p = parsed as Record<string, unknown>;
  const choices = list(p.choices);
  const taken = new Set(choices.map((c) => c.reply));
  const quick = list(p.quick)
    .filter((c) => !taken.has(c.reply))
    .map((c) => ({ ...c, recommended: false }));
  if (choices.length === 0 && quick.length === 0) return null;
  return { choices, quick };
}
