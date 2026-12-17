import { ApiClientError } from '../api/client';
import { activeCityOrThrow, getActiveCity } from '../api/cityBase';

// Mail attachments. Mail carries only text, so a dropped / pasted image is
// stored by the dashboard plane under <city>/.pc/mail-attachments/ and the mail
// body gets the file's absolute path on a 「첨부:」 line. Agents open the file by
// path; the dashboard turns the same path back into an inline image.

export interface MailAttachment {
  /** Absolute path on the city host — what the agent reads. */
  path: string;
  /** Stored file name (unique). */
  name: string;
  /** Dashboard URL that serves the image back. */
  url: string;
  /** The original file name the operator dropped, for the chip label. */
  label: string;
}

export const MAIL_ATTACH_DIR_MARKER = '/.pc/mail-attachments/';
export const MAIL_ATTACH_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';
const ATTACH_LINE_PREFIX = '첨부: ';
const UPLOAD_TIMEOUT_MS = 30_000;

export function isAttachableImage(file: File): boolean {
  return MAIL_ATTACH_ACCEPT.split(',').includes(file.type);
}

export async function uploadMailAttachment(file: File): Promise<MailAttachment> {
  const city = activeCityOrThrow('upload mail attachment');
  const url = `/api/city/${encodeURIComponent(city)}/mail-attachments?name=${encodeURIComponent(
    file.name || 'image.png',
  )}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-GC-Request': 'dashboard' },
    credentials: 'same-origin',
    body: file,
    // 도시가 막 다시 뜨는 중이면 응답이 늦다 — 「올리는 중」에 멈춰 있지 않게 30초에 끊는다.
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text();
    let message = text.trim() || res.statusText || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === 'string') message = parsed.error;
    } catch {
      // not JSON — keep the raw text
    }
    throw new ApiClientError(res.status, message);
  }
  const data = (await res.json()) as { path: string; name: string; url: string };
  return { path: data.path, name: data.name, url: data.url, label: file.name || data.name };
}

/** Appends one 「첨부: <path>」 line per attachment to the mail body. */
export function bodyWithAttachments(body: string, attachments: ReadonlyArray<MailAttachment>): string {
  if (attachments.length === 0) return body;
  const lines = attachments.map((a) => `${ATTACH_LINE_PREFIX}${a.path}`);
  return `${body.replace(/\s+$/, '')}\n\n${lines.join('\n')}`;
}

/** The dashboard URL for an attachment path found in a mail body, or null. */
export function attachmentUrlForPath(path: string): string | null {
  const at = path.indexOf(MAIL_ATTACH_DIR_MARKER);
  if (at < 0) return null;
  const name = path.slice(at + MAIL_ATTACH_DIR_MARKER.length).trim();
  if (name.length === 0 || name.includes('/') || name.startsWith('.')) return null;
  const city = getActiveCity();
  if (city === null) return null;
  return `/api/city/${encodeURIComponent(city)}/mail-attachments/file?name=${encodeURIComponent(name)}`;
}

/** Splits a mail body into its text and the attachment images it names. */
export function splitAttachments(body: string): { text: string; images: { path: string; url: string }[] } {
  const images: { path: string; url: string }[] = [];
  const kept: string[] = [];
  for (const line of body.split('\n')) {
    if (line.startsWith(ATTACH_LINE_PREFIX)) {
      const path = line.slice(ATTACH_LINE_PREFIX.length).trim();
      const url = attachmentUrlForPath(path);
      if (url !== null) {
        images.push({ path, url });
        continue;
      }
    }
    kept.push(line);
  }
  return { text: kept.join('\n').replace(/\s+$/, ''), images };
}
