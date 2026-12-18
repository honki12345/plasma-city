/**
 * 메일 본문·제목에서 누를 수 있는 것을 찾는다: 웹 주소(http·https)와 같은 도시의
 * 카드 번호(메일 자신의 번호와 같은 머리, 예 ca-vdwz·ca-wisp-ed77y·ca-wuy.1).
 */
export type MailTextPart =
  | { kind: 'text'; text: string }
  | { kind: 'url'; text: string; href: string }
  | { kind: 'bead'; text: string; id: string };

/** 주소 끝에 붙어도 주소가 아닌 글자(문장 부호·닫는 괄호). */
const TRAILING = new Set([...'.,;:!?\'"」』)]}>']);

/** 주소 끝의 문장 부호를 떼어 [주소, 뗀 글자]로. 「)」는 짝이 안 맞을 때만 뗀다. */
function trimUrl(raw: string): [string, string] {
  let url = raw;
  while (url.length > 0) {
    const c = url.charAt(url.length - 1);
    if (!TRAILING.has(c)) break;
    if (c === ')' && count(url, '(') >= count(url, ')')) break;
    url = url.slice(0, -1);
  }
  return [url, raw.slice(url.length)];
}

function count(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

/** 메일 번호(ca-wisp-ed77y)에서 도시의 카드 번호 머리(ca)를 얻는다. */
export function beadPrefixOf(mailId: string): string | null {
  const m = /^([a-z][a-z0-9]{0,7})-/.exec(mailId);
  return m?.[1] ?? null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Card ids in a mail, subject first then body, each once (the mail's own id left out). */
export function mailCardIds(mail: { id: string; subject: string; body: string }): string[] {
  const prefix = beadPrefixOf(mail.id);
  if (prefix === null) return [];
  const ids = [mail.subject, mail.body].flatMap((text) =>
    splitMailLinks(text, prefix).flatMap((p) => (p.kind === 'bead' ? [p.id] : [])),
  );
  return [...new Set(ids)].filter((id) => id !== mail.id);
}

export function splitMailLinks(text: string, beadPrefix: string | null): MailTextPart[] {
  const bead = beadPrefix
    ? `|(?<![\\w/-])(${escapeRe(beadPrefix)}-(?:wisp-)?[a-z0-9]{3,8}(?:\\.\\d+)*)(?![\\w-])`
    : '';
  const re = new RegExp(`(https?:\\/\\/[^\\s<>"'「」\`]+)${bead}`, 'g');
  const parts: MailTextPart[] = [];
  let last = 0;
  const push = (t: string) => {
    if (t.length === 0) return;
    const prev = parts[parts.length - 1];
    if (prev?.kind === 'text') prev.text += t;
    else parts.push({ kind: 'text', text: t });
  };
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const [url, tail] = trimUrl(m[1]);
      parts.push({ kind: 'url', text: url, href: url });
      push(tail);
    } else {
      const id = m[2] ?? '';
      parts.push({ kind: 'bead', text: id, id });
    }
    last = m.index + m[0].length;
  }
  push(text.slice(last));
  return parts;
}
