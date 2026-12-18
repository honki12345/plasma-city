import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../Button';
import { MailPartyName } from './MailPartyName';
import { MailAvatar } from './MailAvatar';
import { ThreadMessage, formatAbsolute } from './ThreadMessage';
import { useAgentNameBook } from '../../contexts/AgentNamesContext';
import { resolveMailParty } from '../../lib/agentNames';
import { splitAttachments } from '../../lib/mailAttachments';
import { MAIL } from '../../lib/ko/mail';
import type { AttentionSeverity } from '../../attention/compose';
import type { SupervisorMailItem } from '../../supervisor/mailReads';

// Conversation view, Gmail's shape with the newest on top (훈기님 ca-q2fud):
// the whole thread sits on one sheet split by thin lines, and every mail
// starts with a round initial badge and a bold name so each one's start shows
// even though the line is thin. Order: the newest mail (open) → the reply box
// (`replySlot`) → a small 「이전 이력 · N통」 heading → the earlier mail, newest →
// oldest, each folded to one line (small badge, name, grey first line, time)
// that opens in place on click (훈기님 B안 ca-8spmt).
// Every mail shows — no 「N more」 bundle however long the thread is. The newest
// mail and any mail still unread for the viewer start open, but 「다시 알림 —」
// reminders from controller start folded; one button opens or folds them all, and 「크게 보기 ⤢」 opens the same thread in a 90% window
// (like the session transcript's big view).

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
  replySlot,
  title,
}: {
  /** The thread, oldest first. */
  messages: ReadonlyArray<SupervisorMailItem>;
  isUnreadForViewer: (m: SupervisorMailItem) => boolean;
  severityOf?: (m: SupervisorMailItem) => AttentionSeverity | null;
  /** The reply box: sits right under the newest mail, above the earlier mail. */
  replySlot?: ReactNode;
  /** Thread subject for the big view's heading. */
  title?: string;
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
  // 최신 메일이 맨 위, 그 밑에 답장 칸, 그 아래로 이전 메일이 최신→오래된 순(훈기님 ca-eagty · ca-q2fud).
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);

  const [big, setBig] = useState(false);
  const replyRef = useRef<HTMLLIElement>(null);
  // 「답장」: bring the reply box into view and put the cursor in it.
  const goReply = useCallback(() => {
    const el = replyRef.current;
    if (el === null) return;
    el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    el.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)')?.focus();
  }, []);

  const toolbar = (inBig: boolean) => (
    <div className="flex justify-end items-baseline gap-1 mb-2">
      {many && (
        <Button tone="quiet" size="sm" onClick={toggleAll}>
          {allExpanded ? MAIL.collapseAll : MAIL.expandAll}
        </Button>
      )}
      {!inBig && (
        <Button
          tone="quiet"
          size="sm"
          onClick={() => setBig(true)}
          aria-label={MAIL.bigViewAria}
          title={MAIL.bigViewAria}
        >
          {MAIL.bigView}
        </Button>
      )}
    </div>
  );

  const row = (m: SupervisorMailItem) => {
    const sender = resolveMailParty(m.from, book).label;
    const open = expanded.has(m.id);
    return (
      <li key={m.id} className="border-b border-rule last:border-b-0" data-mail-id={m.id}>
        {open ? (
          <div className="px-4 py-4">
            <ThreadMessage
              conversation
              message={m}
              attentionSeverity={severityOf?.(m) ?? null}
              showSubject={threadSubjectKey(m.subject) !== rootSubject}
              {...(many
                ? { onCollapse: () => toggle(m.id), collapseLabel: MAIL.collapseMessage(sender) }
                : {})}
              {...(replySlot !== undefined
                ? { onReply: goReply, replyLabel: MAIL.replyToMessageAria(sender) }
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
  };

  const [newest, ...earlier] = newestFirst;
  const sheet = (
    <ol
      aria-label={MAIL.threadHistory}
      className="bg-paper border border-rule rounded-md overflow-hidden"
    >
      {newest !== undefined && row(newest)}
      {replySlot !== undefined && (
        <li
          ref={replyRef}
          aria-label={MAIL.replySlot}
          data-reply-slot=""
          className="border-b border-rule last:border-b-0 px-4 py-4 space-y-3"
        >
          {replySlot}
        </li>
      )}
      {earlier.length > 0 && (
        // 답장 칸 밑으로 이어지는 앞 메일 묶음의 제목(훈기님 B안 ca-8spmt). 목록 줄이 아닌 제목이라 listitem에서 뺀다.
        <li
          role="presentation"
          data-earlier-heading=""
          className="border-b border-rule last:border-b-0 px-4 pt-3 pb-2 bg-fg/[0.03]"
        >
          <h3 className="text-label tracking-wider text-fg-muted font-semibold">
            {MAIL.earlierHistory(earlier.length)}
          </h3>
        </li>
      )}
      {earlier.map(row)}
    </ol>
  );

  if (big) {
    return (
      <BigThreadView title={title} onClose={() => setBig(false)}>
        {toolbar(true)}
        {sheet}
      </BigThreadView>
    );
  }
  return (
    <div>
      {toolbar(false)}
      {sheet}
    </div>
  );
}

/**
 * The thread in a window covering 90% of the screen, the same shape as the
 * session transcript's 「크게 보기」: dimmed page behind, 「접기 ×」, Escape or a
 * click outside closes it. Escape is caught in the capture phase so it closes
 * this window and not the mail side panel under it.
 */
function BigThreadView({
  title,
  onClose,
  children,
}: {
  title?: string | undefined;
  onClose: () => void;
  children: ReactNode;
}) {
  const headingId = useId();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      return;
    }
    const id = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(id);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, /* capture */ true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <>
      <div className="fixed inset-0 z-[60] bg-fg/30" aria-hidden="true" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className={[
          'fixed inset-[5%] z-[61] flex flex-col',
          'bg-surface border border-rule rounded-md',
          'transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none',
          visible ? 'opacity-100 scale-100' : 'opacity-0 scale-95',
        ].join(' ')}
      >
        <div className="px-5 pt-4 pb-3 border-b border-rule shrink-0 flex items-baseline gap-3">
          <h2 id={headingId} className="min-w-0 truncate text-title font-semibold text-fg">
            <span className="text-label uppercase tracking-wider text-fg-faint mr-2">
              {MAIL.bigViewHeading}
            </span>
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={MAIL.bigViewCloseAria}
            className="ml-auto shrink-0 text-label uppercase tracking-wider text-fg-muted hover:text-fg transition-colors duration-150 ease-out focus-mark rounded-sm px-1"
          >
            {MAIL.bigViewClose}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </>,
    document.body,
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
      className="w-full text-left flex items-center gap-3 px-4 py-2.5 focus-mark cursor-pointer transition-colors duration-150 ease-out hover:bg-fg/[0.07]"
    >
      <MailAvatar raw={message.from} size="sm" />
      <span className="w-24 shrink-0 truncate text-body">
        <MailPartyName
          raw={message.from}
          className={unread ? 'text-fg font-bold' : 'text-fg font-semibold'}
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
