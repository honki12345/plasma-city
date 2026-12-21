/**
 * Mail topic tag rule, the same as the server's (internal/api/mail_thread_attrs.go
 * cleanMailTag · validMailTag · ca-fbrw6d): at most eight characters not counting
 * spaces, using only Korean or English letters, digits, spaces and hyphens. The
 * server rejects any other tag with 400, so the screen checks first.
 */
export const MAIL_TAG_MAX_CHARS = 8;

const WRAP_MARKS = ' #,·「」"\'`[]()';

/** Folds spaces and strips the marks wrapped around a tag name (「#배포」 → 배포). */
export function cleanMailTag(tag: string): string {
  let t = tag.trim().split(/\s+/).join(' ');
  let start = 0;
  let end = t.length;
  while (start < end && WRAP_MARKS.includes(t.charAt(start))) start++;
  while (end > start && WRAP_MARKS.includes(t.charAt(end - 1))) end--;
  t = t.slice(start, end);
  return t.trim();
}

const HANGUL = /\p{Script=Hangul}/u;

/** Whether a cleaned tag follows the tag rule. */
export function isValidMailTag(tag: string): boolean {
  let n = 0;
  for (const ch of tag) {
    if (ch === ' ') continue;
    if (ch === '-' || /[0-9A-Za-z]/.test(ch) || HANGUL.test(ch)) {
      n++;
      continue;
    }
    return false;
  }
  return n > 0 && n <= MAIL_TAG_MAX_CHARS;
}

/** The server's 400 for a tag that breaks the rule. */
export function isInvalidMailTagError(message: string): boolean {
  return /a tag is at most \d+ characters/i.test(message);
}
