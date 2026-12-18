import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../Button';
import { MailPartyName } from './MailPartyName';
import { ThreadMessage, formatAbsolute } from './ThreadMessage';
import { useAgentNameBook } from '../../contexts/AgentNamesContext';
import { resolveMailParty } from '../../lib/agentNames';
import { splitAttachments } from '../../lib/mailAttachments';
import { MAIL } from '../../lib/ko/mail';
import type { AttentionSeverity } from '../../attention/compose';
import type { SupervisorMailItem } from '../../supervisor/mailReads';

// Conversation view (Outlook's "newest on top" shape): the thread reads newest
// → oldest, so the latest answer is the first thing seen and the history runs
// down below it in order; earlier mail folds to one line (sender, first
// line, time) and opens on click; the newest mail and any mail still unread for
// the viewer start open, but 「다시 알림 —」 reminders from controller start folded; one button opens or folds them all. Attachment images
// show inside an opened mail. The reply box sits after the thread (Mail.tsx).

/** 「Re: 」·「답장: 」·「Fwd: 」 머리말을 떼어 스레드 제목과 비교한다. */
export function threadSubjectKey(subject: string): string {
  let s = subject.trim();
  for (;;) {
    const next = s.replace(/^(re|fw|fwd|답장|전달)\s*:\s*/i, '');
    if (next === s) return s;
    s = next;
  }
}

/**
 * 도시 자동 점검(controller)이 같은 스레드에 보내는 「다시 알림 —」 메일인지.
 * 사람이 그 메일에 단 답장(「Re: 다시 알림 —」 · 보낸 이 human)이나 담당의 답은 다시 알림이 아니다.
 */
export function isReminderMail(m: SupervisorMailItem): boolean {
  return m.from === 'controller' && threadSubjectKey(m.subject).startsWith('다시 알림 —');
}

/**
 * The mail that starts open: the newest mail that is not a reminder (the real
 * question or answer) and every unread mail that is not a reminder. Reminders
 * (「다시 알림 —」 from controller) start folded even when newest or unread
 * (훈기님 요청 ca-8dxly); a thread made only of reminders opens its newest one.
 */
export function defaultExpandedIds(
  messages: ReadonlyArray<SupervisorMailItem>,
  isUnreadForViewer: (m: SupervisorMailItem) => boolean,
): Set<string> {
  const open = new Set<string>();
  const lastReal = [...messages].reverse().find((m) => !isReminderMail(m));
  const last = lastReal ?? messages[messages.length - 1];
  if (last !== undefined) open.add(last.id);
  for (const m of messages) if (isUnreadForViewer(m) && !isReminderMail(m)) open.add(m.id);
  return open;
}

/** First non-empty line of the mail text (attachment lines dropped), folded to one line. */
export function firstLine(body: string): string {
  const { text } = splitAttachments(body);
  const line = text.split('\n').find((l) => l.trim().length > 0) ?? '';
  return line.replace(/\s+/g, ' ').trim();
}

export function ThreadConversation({
  messages,
  isUnreadForViewer,
  severityOf,
}: {
  /** The thread, oldest first. */
  messages: ReadonlyArray<SupervisorMailItem>;
  isUnreadForViewer: (m: SupervisorMailItem) => boolean;
  severityOf?: (m: SupervisorMailItem) => AttentionSeverity | null;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() =>
    defaultExpandedIds(messages, isUnreadForViewer),
  );
  // Mail that arrives while the thread is open (a live re-read) opens like the
  // newest mail does — except a reminder, which stays folded; what the reader
  // folded or opened stays as it is.
  const seen = useRef<Set<string>>(new Set(messages.map((m) => m.id)));
  useEffect(() => {
    const fresh = messages.filter((m) => !seen.current.has(m.id));
    if (fresh.length === 0) return;
    for (const m of fresh) seen.current.add(m.id);
    const last = messages[messages.length - 1];
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const m of fresh) {
        if (isReminderMail(m)) continue;
        if (m.id === last?.id || isUnreadForViewer(m)) next.add(m.id);
      }
      return next;
    });
  }, [isUnreadForViewer, messages]);

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const allExpanded = messages.length > 0 && messages.every((m) => expanded.has(m.id));
  const toggleAll = useCallback(() => {
    setExpanded(allExpanded ? new Set<string>() : new Set(messages.map((m) => m.id)));
  }, [allExpanded, messages]);

  const rootSubject = useMemo(
    () => threadSubjectKey(messages[0]?.subject ?? ''),
    [messages],
  );
  const book = useAgentNameBook();
  const many = messages.length > 1;
  // 최신 메일이 맨 위, 그 아래로 이전 이력이 시간 역순으로 이어진다(훈기님 요청 ca-eagty).
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);

  return (
    <div>
      {many && (
        <div className="flex justify-end mb-2">
          <Button tone="quiet" size="sm" onClick={toggleAll}>
            {allExpanded ? MAIL.collapseAll : MAIL.expandAll}
          </Button>
        </div>
      )}
      <ol aria-label={MAIL.threadHistory} className="border-t border-rule">
        {newestFirst.map((m) => {
          const sender = resolveMailParty(m.from, book).label;
          const open = expanded.has(m.id);
          return (
            <li key={m.id} className="border-b border-rule" data-mail-id={m.id}>
              {open ? (
                <div className="pt-3 pb-1">
                  <ThreadMessage
                    message={m}
                    attentionSeverity={severityOf?.(m) ?? null}
                    showSubject={threadSubjectKey(m.subject) !== rootSubject}
                    {...(many
                      ? { onCollapse: () => toggle(m.id), collapseLabel: MAIL.collapseMessage(sender) }
                      : {})}
                  />
                </div>
              ) : (
                <CollapsedMail
                  message={m}
                  severity={severityOf?.(m) ?? null}
                  unread={isUnreadForViewer(m)}
                  label={MAIL.expandMessage(sender)}
                  onExpand={() => toggle(m.id)}
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function CollapsedMail({
  message,
  severity,
  unread,
  label,
  onExpand,
}: {
  message: SupervisorMailItem;
  severity: AttentionSeverity | null;
  unread: boolean;
  label: string;
  onExpand: () => void;
}) {
  const preview = firstLine(message.body);
  const images = splitAttachments(message.body).images.length;
  return (
    <button
      type="button"
      onClick={onExpand}
      {...(severity === null ? {} : { 'data-attention-severity': severity })}
      aria-expanded={false}
      aria-label={label}
      title={label}
      className="w-full text-left flex items-baseline gap-3 py-2.5 rounded-sm focus-mark hover:bg-surface-tint"
    >
      <span className="w-28 shrink-0 truncate text-label uppercase tracking-wider">
        <MailPartyName
          raw={message.from}
          className={unread ? 'text-fg font-semibold' : 'text-fg-muted'}
        />
      </span>
      <span className={`min-w-0 flex-1 truncate text-body ${unread ? 'text-fg' : 'text-fg-muted'}`}>
        {preview.length > 0 ? preview : MAIL.noPreview}
      </span>
      {images > 0 && (
        <span className="shrink-0 text-label text-fg-faint border border-rule rounded-sm px-1.5">
          {MAIL.imageCount(images)}
        </span>
      )}
      <span className="shrink-0 text-label uppercase tracking-wider text-fg-faint tnum">
        {formatAbsolute(message.created_at)}
      </span>
    </button>
  );
}
