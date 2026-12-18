import { StatusBadge } from '../StatusBadge';
import { PROMPT_INJECTION_NOTICE } from '../../lib/constants';
import { MailPartyName } from './MailPartyName';
import { MailLinkedText } from './MailLinkedText';
import { beadPrefixOf } from '../../lib/mailLinks';
import { splitAttachments } from '../../lib/mailAttachments';
import { MAIL, MAIL_ATTACH } from '../../lib/ko/mail';
import type { AttentionSeverity } from '../../attention/compose';
import type { SupervisorMailItem } from '../../supervisor/mailReads';

export function ThreadMessage({
  message,
  attentionSeverity = null,
}: {
  message: SupervisorMailItem;
  attentionSeverity?: AttentionSeverity | null;
}) {
  const { text, images } = splitAttachments(message.body);
  const beadPrefix = beadPrefixOf(message.id);
  return (
    <article
      {...attentionAttrs(attentionSeverity)}
      className="space-y-3 pb-4 border-b border-rule last:border-0"
    >
      <header className="flex items-baseline justify-between gap-3">
        <div className="text-label uppercase tracking-wider text-fg-muted min-w-0 [overflow-wrap:anywhere]">
          <MailPartyName raw={message.from} className="text-fg font-medium" />
          <span className="mx-1.5 text-fg-faint">→</span>
          <MailPartyName raw={message.to} />
        </div>
        <span className="flex items-baseline gap-2 shrink-0">
          {message.archived === true && (
            <span className="text-label text-fg-muted border border-rule rounded-sm px-1.5">
              {MAIL.archivedBadge}
            </span>
          )}
          <span className="text-label uppercase tracking-wider text-fg-faint tnum">
            {formatAbsolute(message.created_at)}
          </span>
        </span>
      </header>
      <p className="text-title font-semibold text-fg [overflow-wrap:anywhere]">
        <MailLinkedText text={message.subject} beadPrefix={beadPrefix} />
      </p>
      <StatusBadge tone="warn" label={PROMPT_INJECTION_NOTICE} />
      <pre className="text-body whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed text-fg">
        <MailLinkedText text={text} beadPrefix={beadPrefix} />
      </pre>
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-3" aria-label={MAIL_ATTACH.inMail}>
          {images.map((img) => (
            <li key={img.url}>
              <a href={img.url} target="_blank" rel="noreferrer" title={img.path}>
                <img
                  src={img.url}
                  alt={img.path.split('/').pop() ?? MAIL_ATTACH.inMail}
                  className="max-h-60 max-w-full rounded-sm border border-rule bg-surface-tint"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function attentionAttrs(severity: AttentionSeverity | null): {
  'data-attention-severity'?: AttentionSeverity;
} {
  return severity === null ? {} : { 'data-attention-severity': severity };
}

function formatAbsolute(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '·';
  return new Date(ms).toLocaleString('ko-KR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
