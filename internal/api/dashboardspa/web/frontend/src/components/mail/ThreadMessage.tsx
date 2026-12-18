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
  showSubject = true,
  onCollapse,
  collapseLabel,
}: {
  message: SupervisorMailItem;
  attentionSeverity?: AttentionSeverity | null;
  /** 대화 보기에서는 제목이 스레드 제목과 같으면 되풀이하지 않는다. */
  showSubject?: boolean;
  /** 있으면 머리 줄을 눌러 이 메일을 다시 접는다(대화 보기). */
  onCollapse?: () => void;
  collapseLabel?: string;
}) {
  const { text, images } = splitAttachments(message.body);
  const beadPrefix = beadPrefixOf(message.id);
  const headerContent = (
    <>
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
    </>
  );
  return (
    <article
      {...attentionAttrs(attentionSeverity)}
      className="space-y-3 pb-4 border-b border-rule last:border-0"
    >
      {onCollapse !== undefined ? (
        <button
          type="button"
          onClick={onCollapse}
          aria-expanded={true}
          aria-label={collapseLabel}
          title={collapseLabel}
          className="w-full text-left flex items-baseline justify-between gap-3 rounded-sm focus-mark hover:bg-surface-tint"
        >
          {headerContent}
        </button>
      ) : (
        <header className="flex items-baseline justify-between gap-3">{headerContent}</header>
      )}
      {showSubject && (
        <p className="text-title font-semibold text-fg [overflow-wrap:anywhere]">
          <MailLinkedText text={message.subject} beadPrefix={beadPrefix} />
        </p>
      )}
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

export function formatAbsolute(iso: string): string {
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
