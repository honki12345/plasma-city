import { getActiveCity } from '../api/cityBase';
import type { MailAttachment } from './mailAttachments';

// Mail drafts: a half-written new mail or reply survives closing the window by
// mistake (clicking outside, switching mail). Stored in this browser only
// (localStorage), per city and per key ('compose' or 'reply:<mail id>'), and
// cleared when the mail is sent.

export interface MailDraft {
  subject?: string;
  body?: string;
  to?: string;
  picked?: string[];
  attachments?: MailAttachment[];
  savedAt?: number;
}

const PREFIX = 'pc-mail-draft';
/** Drafts older than this are dropped on read. */
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function storageKey(key: string): string | null {
  const city = getActiveCity();
  return city === null ? null : `${PREFIX}:${city}:${key}`;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadMailDraft(key: string): MailDraft | null {
  const k = storageKey(key);
  const s = storage();
  if (k === null || s === null) return null;
  try {
    const raw = s.getItem(k);
    if (raw === null) return null;
    const draft = JSON.parse(raw) as MailDraft;
    if (typeof draft !== 'object' || draft === null) return null;
    if (typeof draft.savedAt === 'number' && Date.now() - draft.savedAt > MAX_AGE_MS) {
      s.removeItem(k);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function isEmptyDraft(d: MailDraft): boolean {
  return (
    (d.subject ?? '').trim() === '' &&
    (d.body ?? '').trim() === '' &&
    (d.to ?? '').trim() === '' &&
    (d.attachments ?? []).length === 0
  );
}

/** Saves the draft, or removes it when nothing was written. */
export function saveMailDraft(key: string, draft: MailDraft): void {
  const k = storageKey(key);
  const s = storage();
  if (k === null || s === null) return;
  try {
    if (isEmptyDraft(draft)) s.removeItem(k);
    else s.setItem(k, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    // quota / private mode — a draft is a nicety, never a blocker
  }
}

export function clearMailDraft(key: string): void {
  const k = storageKey(key);
  const s = storage();
  if (k === null || s === null) return;
  try {
    s.removeItem(k);
  } catch {
    // ignore
  }
}
