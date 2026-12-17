import { useCallback, useEffect, useRef, useState } from 'react';
import { formatApiError } from '../../api/client';
import {
  READ_ONLY_CONTROL_TITLE,
  ReadOnlyBadge,
  useReadOnly,
} from '../../contexts/ReadOnlyContext';
import { useOperatorConfig } from '../../contexts/OperatorConfigContext';
import { useViewingAs } from '../../contexts/ViewingAsContext';
import { displayLabel } from '../../hooks/aliasPriority';
import { stripPackPrefix } from '../../lib/agentNames';
import { listSupervisorAgents } from '../../supervisor/agentReads';
import { sendSupervisorMail, suggestSupervisorMailSubject } from '../../supervisor/mailWrites';
import { bodyWithAttachments, type MailAttachment } from '../../lib/mailAttachments';
import { clearMailDraft, loadMailDraft, saveMailDraft } from '../../lib/mailDrafts';
import { AttachmentDrop } from './AttachmentDrop';
import { Button } from '../Button';
import { Field } from '../Field';
import { Modal } from '../Modal';
import { StatusBadge } from '../StatusBadge';
import { MAIL_COMPOSE, MAIL_DRAFT } from '../../lib/ko/mail';

/** 체크박스에 올리는 담당: 규칙 팩(inbox)의 담당만. 도시 안쪽 담당(core.*)은 메일 받는 곳이 아니다. */
const RECIPIENT_PACK = 'inbox';
/** 처음에 체크해 두는 담당(늘 떠 있어 바로 읽는 입구). */
const DEFAULT_RECIPIENT_LABEL = 'mayor';
/** 새 메일 쓰던 내용을 보존하는 키. */
const DRAFT_KEY = 'compose';

interface Recipient {
  /** 메일 받는 사람 값(담당 이름 전체, 예 inbox.mayor). */
  template: string;
  /** 화면에 보이는 이름(팩 접두사 없이, 예 mayor). */
  label: string;
}

async function loadRecipients(): Promise<Recipient[]> {
  const list = await listSupervisorAgents();
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const agent of list.items) {
    if (agent.pack !== RECIPIENT_PACK) continue;
    const template = (agent.pool ?? agent.name).trim();
    if (template.length === 0 || seen.has(template)) continue;
    seen.add(template);
    out.push({
      template,
      label: stripPackPrefix(template, agent.pack),
    });
  }
  return out;
}

/** 전달: 원 메일을 담아 새 메일 창을 연다(받는 사람은 비워 둔다). */
export interface ComposeSeed {
  /** 원 메일 id — 전달 쓰던 내용은 메일마다 따로 보존한다. */
  key: string;
  subject: string;
  body: string;
  attachments?: MailAttachment[];
}

interface ComposeModalProps {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
  seed?: ComposeSeed | null;
  /** Test seam. */
  suggestSubject?: (body: string) => Promise<{ subject: string; source: string }>;
}

/** 본문이 이만큼 쌓이고 제목이 비어 있으면 제목을 제안한다. */
const SUGGEST_MIN_BODY = 15;
const SUGGEST_DEBOUNCE_MS = 1200;

export function ComposeModal({
  open,
  onClose,
  onSent,
  seed = null,
  suggestSubject = suggestSupervisorMailSubject,
}: ComposeModalProps) {
  const draftKey = seed ? `forward:${seed.key}` : DRAFT_KEY;
  const { viewingAs } = useViewingAs();
  const readOnly = useReadOnly();
  const { operatorAlias: OPERATOR_ALIAS, operatorWireAlias } = useOperatorConfig();
  const [to, setTo] = useState('');
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<MailAttachment[]>([]);
  const [restored, setRestored] = useState(false);
  /** 창을 연 뒤 쓰던 내용을 불러오기 전에는 저장하지 않는다(빈 값으로 덮지 않게). */
  const [draftReady, setDraftReady] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const suggestSeq = useRef(0);

  useEffect(() => {
    if (!open) {
      setDraftReady(false);
      return;
    }
    const draft = loadMailDraft(draftKey);
    setTo(draft?.to ?? '');
    setSubject(draft?.subject ?? seed?.subject ?? '');
    setBody(draft?.body ?? seed?.body ?? '');
    setAttachments(draft?.attachments ?? seed?.attachments ?? []);
    setRestored(draft !== null);
    setSuggestion(null);
    const draftHasPicked = (draft?.picked?.length ?? 0) > 0;
    if (draftHasPicked) setPicked(new Set(draft?.picked));
    else setPicked(new Set());
    setError(null);
    setDraftReady(true);
    let alive = true;
    loadRecipients()
      .then((list) => {
        if (!alive) return;
        setRecipients(list);
        // 쓰던 내용에 고른 담당이 있으면 그대로 두고, 없을 때만 mayor를 기본으로.
        // 전달은 다른 담당에게 보내는 일이라 기본으로 고르지 않는다.
        if (draftHasPicked || seed) return;
        const first = list.find((r) => r.label === DEFAULT_RECIPIENT_LABEL);
        // 목록을 읽는 사이 사람이 이미 고른 게 있으면 덮지 않는다.
        if (first !== undefined) setPicked((prev) => (prev.size > 0 ? prev : new Set([first.template])));
      })
      .catch(() => {
        // 목록을 못 읽어도 직접 입력으로 보낼 수 있다.
        if (alive) setRecipients([]);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 창을 열 때(또는 전달 대상이 바뀔 때)만 불러온다.
  }, [open, draftKey]);

  // 쓰는 대로 이 브라우저에 보존한다(실수로 창을 닫아도 다시 열면 그대로).
  useEffect(() => {
    if (!open || !draftReady) return;
    saveMailDraft(draftKey, { to, subject, body, picked: [...picked], attachments });
  }, [open, draftReady, draftKey, to, subject, body, picked, attachments]);

  const requestSuggestion = useCallback(
    async (text: string) => {
      const seq = ++suggestSeq.current;
      setSuggesting(true);
      try {
        const res = await suggestSubject(text);
        if (seq !== suggestSeq.current) return;
        const next = res.subject.trim();
        setSuggestion(next.length > 0 ? next : null);
      } catch {
        if (seq === suggestSeq.current) setSuggestion(null);
      } finally {
        if (seq === suggestSeq.current) setSuggesting(false);
      }
    },
    [suggestSubject],
  );

  // 제목이 비어 있고 본문이 쌓이면, 쓰기를 잠깐 멈췄을 때 제목을 제안한다.
  useEffect(() => {
    if (!open || !draftReady || readOnly) return;
    const text = body.trim();
    if (subject.trim() !== '' || text.length < SUGGEST_MIN_BODY) return;
    const t = setTimeout(() => void requestSuggestion(text), SUGGEST_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [open, draftReady, readOnly, body, subject, requestSuggestion]);

  const discardDraft = useCallback(() => {
    clearMailDraft(draftKey);
    setTo('');
    setSubject('');
    setBody('');
    setAttachments([]);
    setRestored(false);
  }, [draftKey]);

  const onSend = useCallback(async () => {
    // Defense-in-depth: the disabled Send button already blocks this, but a
    // keyboard/programmatic path must never reach a write the server 405s.
    if (readOnly) return;
    setSending(true);
    setError(null);
    const targets = [...picked];
    const typed = to.trim();
    if (typed.length > 0 && !targets.includes(typed)) targets.push(typed);
    const failed: string[] = [];
    const sentTo: string[] = [];
    let firstError: unknown = null;
    try {
      // 받는 사람마다 기존 보내기를 한 번씩 부른다.
      for (const target of targets) {
        try {
          await sendSupervisorMail(
            { to: target, subject, body: bodyWithAttachments(body, attachments) },
            operatorWireAlias,
          );
          sentTo.push(target);
        } catch (err) {
          failed.push(target);
          firstError ??= err;
        }
      }
      if (failed.length === 0) {
        clearMailDraft(draftKey);
        setTo('');
        setSubject('');
        setBody('');
        setAttachments([]);
        setPicked(new Set());
        setRestored(false);
        onSent();
      } else {
        // 일부만 갔으면 어디로 갔고 어디가 실패했는지 보여 준다. 간 곳은 체크를 풀어 다시 보내도 중복이 없게 한다.
        setPicked((prev) => new Set([...prev].filter((t) => !sentTo.includes(t))));
        if (sentTo.includes(typed)) setTo('');
        setError(
          `${formatApiError(firstError, MAIL_COMPOSE.sendFailed)}${MAIL_COMPOSE.partialResult(sentTo, failed)}`,
        );
      }
    } finally {
      setSending(false);
    }
  }, [attachments, body, draftKey, onSent, picked, readOnly, subject, to, operatorWireAlias]);

  const canSend =
    !readOnly &&
    viewingAs.isOperator &&
    (picked.size > 0 || to.trim().length > 0) &&
    subject.length > 0 &&
    body.length > 0 &&
    !sending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={seed ? MAIL_COMPOSE.forwardTitle : MAIL_COMPOSE.title}
      caption={MAIL_COMPOSE.caption}
      widthClass="max-w-2xl"
      footer={
        <>
          <Button tone="quiet" size="sm" onClick={onClose}>
            {MAIL_COMPOSE.cancel}
          </Button>
          <Button
            tone="accent"
            size="sm"
            disabled={!canSend}
            title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
            onClick={() => void onSend()}
          >
            {sending ? MAIL_COMPOSE.sending : MAIL_COMPOSE.send}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={MAIL_COMPOSE.from} variant="form">
          <input
            type="text"
            value={
              viewingAs.isOperator
                ? displayLabel(OPERATOR_ALIAS, OPERATOR_ALIAS)
                : MAIL_COMPOSE.fromReadingAs(displayLabel(OPERATOR_ALIAS, OPERATOR_ALIAS))
            }
            disabled
            className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg-muted italic"
          />
        </Field>
        <Field label={MAIL_COMPOSE.to} variant="form">
          <div className="space-y-2">
            {recipients.length > 0 && (
              <ul
                className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                aria-label={MAIL_COMPOSE.recipients}
              >
                {recipients.map((r) => {
                  const on = picked.has(r.template);
                  return (
                    <li key={r.template}>
                      <label
                        title={r.template}
                        className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-body transition-colors select-none focus-within:ring-2 focus-within:ring-accent/40 ${
                          on
                            ? 'border-accent bg-accent/10 font-semibold text-accent'
                            : 'border-rule bg-surface text-fg hover:border-fg-muted'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={on}
                          onChange={(e) =>
                            setPicked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(r.template);
                              else next.delete(r.template);
                              return next;
                            })
                          }
                        />
                        <span aria-hidden="true" className="w-3 text-center">
                          {on ? '✓' : ''}
                        </span>
                        <span className="truncate">{r.label}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <input
              type="text"
              aria-label={MAIL_COMPOSE.to}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder={MAIL_COMPOSE.toPlaceholder}
              className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none transition-colors"
            />
          </div>
        </Field>
        <div className="space-y-1.5">
          <Field label={MAIL_COMPOSE.subject} variant="form">
            <input
              type="text"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                if (e.target.value === suggestion) setSuggestion(null);
              }}
              maxLength={200}
              className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg focus:border-accent focus:outline-none transition-colors"
            />
          </Field>
          <div className="flex min-h-7 flex-wrap items-center gap-2">
            {suggestion !== null && suggestion !== subject.trim() && (
              <button
                type="button"
                onClick={() => {
                  setSubject(suggestion);
                  setSuggestion(null);
                }}
                aria-label={MAIL_COMPOSE.applySuggestionLabel(suggestion)}
                className="max-w-full truncate rounded-full border border-accent/60 bg-accent/10 px-3 py-0.5 text-caption text-accent hover:bg-accent/20"
              >
                ✨ {suggestion}
              </button>
            )}
            {suggesting && <span className="text-caption text-fg-muted">{MAIL_COMPOSE.suggesting}</span>}
            {!suggesting && body.trim().length > 0 && (
              <button
                type="button"
                disabled={readOnly}
                onClick={() => void requestSuggestion(body.trim())}
                className="text-caption text-fg-muted hover:text-accent hover:underline disabled:opacity-50"
              >
                {suggestion === null ? MAIL_COMPOSE.suggest : MAIL_COMPOSE.suggestAgain}
              </button>
            )}
          </div>
        </div>
        <AttachmentDrop attachments={attachments} onChange={setAttachments} disabled={readOnly}>
          <Field label={MAIL_COMPOSE.body} variant="form">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={10}
              maxLength={16 * 1024}
              className="w-full bg-surface-tint border border-rule rounded-sm px-3 py-2 text-body text-fg focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40 resize-y"
            />
          </Field>
        </AttachmentDrop>
        {restored && (
          <div className="flex items-center gap-3 text-caption text-fg-muted">
            <span>{MAIL_DRAFT.restored}</span>
            <button type="button" className="text-accent hover:underline" onClick={discardDraft}>
              {MAIL_DRAFT.discard}
            </button>
          </div>
        )}
        {readOnly && <ReadOnlyBadge />}
        {!viewingAs.isOperator && (
          <StatusBadge
            tone="warn"
            label={MAIL_COMPOSE.readingAsWarning(displayLabel(viewingAs.alias, OPERATOR_ALIAS))}
          />
        )}
        {error && <StatusBadge tone="stuck" label={error} />}
      </div>
    </Modal>
  );
}
