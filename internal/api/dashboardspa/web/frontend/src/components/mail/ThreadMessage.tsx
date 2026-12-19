import { useState, type MouseEvent } from 'react';
import { StatusBadge } from '../StatusBadge';
import { ImageLightbox } from './ImageLightbox';
import { PROMPT_INJECTION_NOTICE } from '../../lib/constants';
import { MailPartyName } from './MailPartyName';
import { MailAvatar } from './MailAvatar';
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
  onReply,
  replyLabel,
  conversation = false,
}: {
  message: SupervisorMailItem;
  attentionSeverity?: AttentionSeverity | null;
  /** 대화 보기에서는 제목이 스레드 제목과 같으면 되풀이하지 않는다. */
  showSubject?: boolean;
  /**
   * 참이면 Gmail식 대화 보기의 펼친 메일로 그린다: 큰 동그라미 머리글자·굵은 이름·「받는 사람」 줄,
   * 오른쪽 위 「답장」·「접기 ▴」.
   */
  conversation?: boolean;
  /** 있으면 이름 줄이나 「접기 ▴」를 눌러 이 메일을 다시 한 줄로 접는다(대화 보기). */
  onCollapse?: () => void;
  collapseLabel?: string;
  /** 있으면 「답장」 버튼이 보인다(답장 칸으로 이동). */
  onReply?: () => void;
  replyLabel?: string;
}) {
  if (conversation) {
    return (
      <ConversationMessage
        message={message}
        attentionSeverity={attentionSeverity}
        showSubject={showSubject}
        onCollapse={onCollapse}
        collapseLabel={collapseLabel}
        onReply={onReply}
        replyLabel={replyLabel}
      />
    );
  }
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
      <header className="flex items-baseline justify-between gap-3">{headerContent}</header>
      <MessageBody message={message} showSubject={showSubject} />
    </article>
  );
}

/** Gmail-style opened mail inside the conversation view. */
function ConversationMessage({
  message,
  attentionSeverity,
  showSubject,
  onCollapse,
  collapseLabel,
  onReply,
  replyLabel,
}: {
  message: SupervisorMailItem;
  attentionSeverity: AttentionSeverity | null;
  showSubject: boolean;
  onCollapse?: (() => void) | undefined;
  collapseLabel?: string | undefined;
  onReply?: (() => void) | undefined;
  replyLabel?: string | undefined;
}) {
  const quietButton =
    'text-label text-fg-muted border border-rule rounded-sm px-2 py-0.5 hover:text-fg hover:bg-fg/[0.06] focus-mark transition-colors duration-150 ease-out';
  return (
    <article {...attentionAttrs(attentionSeverity)} className="flex gap-3">
      <MailAvatar raw={message.from} size="lg" />
      <div className="min-w-0 flex-1 space-y-3">
        <header className="flex items-start justify-between gap-3">
          {/* 이름 줄을 눌러도 접힌다(마우스 편의 · 글자판은 「접기 ▴」 버튼). */}
          <div
            data-mail-header=""
            onClick={onCollapse}
            className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${onCollapse !== undefined ? 'cursor-pointer' : ''}`}
          >
            <MailPartyName raw={message.from} className="text-title font-semibold text-fg" />
            <div className="text-label text-fg-muted">
              <span className="mr-1">{MAIL.toLine}</span>
              <MailPartyName raw={message.to} />
            </div>
          </div>
          <span className="flex items-center gap-2 shrink-0">
            {message.archived === true && (
              <span className="text-label text-fg-muted border border-rule rounded-sm px-1.5">
                {MAIL.archivedBadge}
              </span>
            )}
            <span className="text-label uppercase tracking-wider text-fg-faint tnum">
              {formatAbsolute(message.created_at)}
            </span>
            {onReply !== undefined && (
              <button
                type="button"
                onClick={onReply}
                aria-label={replyLabel}
                title={replyLabel}
                className={quietButton}
              >
                ↩ {MAIL.replyToMessage}
              </button>
            )}
            {onCollapse !== undefined && (
              <button
                type="button"
                onClick={onCollapse}
                aria-expanded={true}
                aria-label={collapseLabel}
                title={collapseLabel}
                className={quietButton}
              >
                {MAIL.collapseShort}
              </button>
            )}
          </span>
        </header>
        <MessageBody message={message} showSubject={showSubject} />
      </div>
    </article>
  );
}

function MessageBody({
  message,
  showSubject,
}: {
  message: SupervisorMailItem;
  showSubject: boolean;
}) {
  const { text, images } = splitAttachments(message.body);
  const beadPrefix = beadPrefixOf(message.id);
  // 크게 보기 창에 띄운 사진 순번(null이면 닫힘).
  const [viewing, setViewing] = useState<number | null>(null);
  const openViewer = (i: number) => (e: MouseEvent<HTMLAnchorElement>) => {
    // ⌘·Ctrl·Shift·가운데 단추로 누르면 예전처럼 새 탭에서 원본을 연다.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setViewing(i);
  };
  return (
    <>
      {showSubject && (
        <p className="text-title font-semibold text-fg [overflow-wrap:anywhere]">
          <MailLinkedText text={message.subject} beadPrefix={beadPrefix} />
        </p>
      )}
      <StatusBadge tone="warn" label={PROMPT_INJECTION_NOTICE} />
      {/* 첨부 사진은 본문 글보다 위에 둔다 — 시안·화면을 먼저 보고 글을 읽게(ca-ru197w). */}
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-3" aria-label={MAIL_ATTACH.inMail}>
          {images.map((img, i) => {
            const name = img.path.split('/').pop() ?? MAIL_ATTACH.inMail;
            return (
              <li key={img.url}>
                <a
                  href={img.url}
                  target="_blank"
                  rel="noreferrer"
                  title={img.path}
                  aria-label={MAIL_ATTACH.openViewer(name)}
                  onClick={openViewer(i)}
                  className="block cursor-zoom-in rounded-sm focus-mark"
                >
                  <img
                    src={img.url}
                    alt={name}
                    className="max-h-60 max-w-full rounded-sm border border-rule bg-surface-tint"
                  />
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <pre className="text-body whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed text-fg">
        <MailLinkedText text={text} beadPrefix={beadPrefix} />
      </pre>
      {viewing !== null && images.length > 0 && (
        <ImageLightbox
          images={images}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </>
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
