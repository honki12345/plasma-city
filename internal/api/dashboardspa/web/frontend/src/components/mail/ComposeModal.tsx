import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCached, invalidate, setCached } from '../../api/cache';
import { getActiveCity } from '../../api/cityBase';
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
import { sendSupervisorMail } from '../../supervisor/mailWrites';
import { bodyWithAttachments, type MailAttachment } from '../../lib/mailAttachments';
import { clearMailDraft, loadMailDraft, saveMailDraft } from '../../lib/mailDrafts';
import { isValidMailTag } from '../../lib/mailTags';
import { AttachmentDrop } from './AttachmentDrop';
import { useSendShortcut, useWindowSendShortcut } from './useSendShortcut';
import { Button } from '../Button';
import { Field } from '../Field';
import { Modal } from '../Modal';
import { StatusBadge } from '../StatusBadge';
import { MAIL_COMPOSE, MAIL_DRAFT, MAIL_TAGS } from '../../lib/ko/mail';
import { PriorityButton } from './MailPriority';
import { AddTagButton, TagChip } from './MailTags';
import { mailThreadKey } from '../../supervisor/mailReads';
import {
  requestMailAutoTags,
  updateMailThreadAttrs,
  type MailPriority,
} from '../../supervisor/mailThreadAttrs';
import { ShortcutKey, sendShortcutLabel } from './ShortcutKey';

/** 체크박스에 올리는 담당: 규칙 팩(inbox)의 담당만. 도시 안쪽 담당(core.*)은 메일 받는 곳이 아니다. */
const RECIPIENT_PACK = 'inbox';
/** 새 메일·전달을 열면 처음에 골라 두는 담당(늘 떠 있어 바로 읽는 입구 · 훈기님 요청 ca-0fpck · 전달도 같게 ca-nm3ng). */
const DEFAULT_RECIPIENT_LABEL = 'mayor';
/** 담당 목록을 아직 못 읽었을 때 기본으로 고르는 값(목록이 오면 목록의 mayor로 맞춘다). */
const DEFAULT_RECIPIENT_TEMPLATE = `${RECIPIENT_PACK}.${DEFAULT_RECIPIENT_LABEL}`;
/** 담당 목록을 도시별로 기억해 두는 캐시 키 앞부분(창을 다시 열 때 기다리지 않게). */
const RECIPIENT_CACHE_PREFIX = 'compose-recipients:';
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

function recipientCacheKey(): string {
  return `${RECIPIENT_CACHE_PREFIX}${getActiveCity() ?? ''}`;
}

const inflight = new Map<string, Promise<Recipient[]>>();

/** 시험용: 기억해 둔 담당 목록과 읽는 중인 요청을 비운다. */
export function resetComposeRecipients(): void {
  invalidate(RECIPIENT_CACHE_PREFIX);
  inflight.clear();
}

/** 담당 목록을 읽어 캐시에 둔다. 같은 도시에서 이미 읽는 중이면 그 요청을 같이 기다린다. */
function fetchRecipients(): Promise<Recipient[]> {
  const key = recipientCacheKey();
  const pending = inflight.get(key);
  if (pending) return pending;
  const run = loadRecipients()
    .then((list) => {
      setCached(key, list);
      return list;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}

/** 기본으로 고를 담당: 목록에 mayor가 있으면 그 값, 목록이 아직 없으면 inbox.mayor. */
function defaultRecipient(list: Recipient[] | undefined): string | null {
  if (list === undefined) return DEFAULT_RECIPIENT_TEMPLATE;
  return list.find((r) => r.label === DEFAULT_RECIPIENT_LABEL)?.template ?? null;
}

/** 전달: 원 메일을 담아 새 메일 창을 연다(받는 사람은 새 메일처럼 mayor를 골라 둔다). */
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
  /** Tag names in use, for the tag picker (plasmacity ca-b69dn). */
  knownTags?: ReadonlyArray<string>;
  /** Called after the new conversation got its urgency / tags. */
  onSentThread?: () => void;
}

export function ComposeModal({
  open,
  onClose,
  onSent,
  seed = null,
  knownTags = [],
  onSentThread,
}: ComposeModalProps) {
  const draftKey = seed ? `forward:${seed.key}` : DRAFT_KEY;
  const { viewingAs } = useViewingAs();
  const readOnly = useReadOnly();
  const { operatorAlias: OPERATOR_ALIAS, operatorWireAlias } = useOperatorConfig();
  const [to, setTo] = useState('');
  const [recipients, setRecipients] = useState<Recipient[]>(
    () => getCached<Recipient[]>(recipientCacheKey()) ?? [],
  );
  /** 창을 연 뒤 사람이 받는 사람 칸을 직접 눌렀는지(눌렀으면 목록이 늦게 와도 덮지 않는다). */
  const touchedRef = useRef(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<MailAttachment[]>([]);
  const [restored, setRestored] = useState(false);
  /** 창을 연 뒤 쓰던 내용을 불러오기 전에는 저장하지 않는다(빈 값으로 덮지 않게). */
  const [draftReady, setDraftReady] = useState(false);
  const [sending, setSending] = useState(false);
  // 새 대화의 긴급도·태그(시안4 ⑦): 보내면 그 대화에 달리고, 주제 태그는 자동으로도 붙는다.
  const [priority, setPriority] = useState<MailPriority>('normal');
  const [tags, setTags] = useState<string[]>([]);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // 메일 화면에 들어오면(창을 열기 전에) 담당 목록을 미리 읽어 둔다 — 「새 메일」을 누르면 바로 보이게.
  useEffect(() => {
    fetchRecipients().catch(() => {
      // 미리 읽기 실패는 창을 열 때 다시 시도한다.
    });
  }, []);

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
    const draftHasPicked = (draft?.picked?.length ?? 0) > 0;
    touchedRef.current = false;
    // 쓰던 내용에 고른 담당이 있으면 그대로 살린다. 없으면 새 메일·전달 모두 mayor를 바로 골라 둔다
    // (목록 응답을 기다리지 않는다 — 기억해 둔 목록이 있으면 그 값, 없으면 inbox.mayor).
    const cached = getCached<Recipient[]>(recipientCacheKey());
    if (cached !== undefined) setRecipients(cached);
    if (draftHasPicked) setPicked(new Set(draft?.picked));
    else {
      const first = defaultRecipient(cached);
      setPicked(first === null ? new Set() : new Set([first]));
    }
    setError(null);
    setPriority('normal');
    setTags([]);
    setPriorityOpen(false);
    setTagPickerOpen(false);
    setDraftReady(true);
    let alive = true;
    fetchRecipients()
      .then((list) => {
        if (!alive) return;
        setRecipients(list);
        // 사람이 이미 고쳐 골랐거나 쓰던 내용의 선택이면 덮지 않는다. 아니면 새 목록의 mayor로 맞춘다.
        if (draftHasPicked || touchedRef.current) return;
        const first = defaultRecipient(list);
        setPicked(first === null ? new Set() : new Set([first]));
      })
      .catch(() => {
        // 목록을 못 읽어도 고른 담당(mayor)·직접 입력으로 보낼 수 있다.
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 창을 열 때(또는 전달 대상이 바뀔 때)만 불러온다.
  }, [open, draftKey]);

  // 창을 열면 커서를 바로 본문 칸에 둔다(받는 사람은 mayor가 골라져 있어 바로 쓰면 된다 · ca-ksryp).
  // 전달은 원 메일 머리말 위 빈 줄(맨 앞)에, 쓰던 내용을 살렸으면 그 끝에 둔다.
  // 커서를 먼저 옮기고 포커스한다: 값을 막 넣은 칸은 커서가 끝에 있어 먼저 포커스하면
  // 브라우저가 본문을 맨 아래로 스크롤하고, 뒤에 커서만 앞으로 옮겨도 스크롤은 그대로다(ca-cg84hm).
  useEffect(() => {
    if (!open || !draftReady) return;
    const el = bodyRef.current;
    if (el === null) return;
    const atStart = Boolean(seed) && !restored;
    const at = atStart ? 0 : el.value.length;
    el.setSelectionRange(at, at);
    el.focus();
    if (atStart) el.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 창을 열 때(또는 전달 대상이 바뀔 때)만 옮긴다.
  }, [open, draftReady, draftKey]);

  // 쓰는 대로 이 브라우저에 보존한다(실수로 창을 닫아도 다시 열면 그대로).
  useEffect(() => {
    if (!open || !draftReady) return;
    saveMailDraft(draftKey, { to, subject, body, picked: [...picked], attachments });
  }, [open, draftReady, draftKey, to, subject, body, picked, attachments]);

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
          const sent = await sendSupervisorMail(
            {
              to: target,
              subject: subject.trim(),
              body: bodyWithAttachments(body, attachments),
              // 받는 담당이 바로 차례를 받는다(pc mail send --notify).
              notify: true,
            },
            operatorWireAlias,
          );
          sentTo.push(target);
          if (sent?.id) {
            // The mail went out; its urgency / tags are best-effort on top.
            const key = mailThreadKey(sent);
            // The server 400s the whole patch for a tag that breaks the tag rule
            // (ca-fbrw6d), so only rule-following tags go out, and the urgency is
            // saved on its own so a bad tag can never take it down with it.
            const okTags = tags.filter(isValidMailTag);
            try {
              if (priority !== 'normal') await updateMailThreadAttrs(key, { priority });
            } catch {
              // 긴급도는 나중에 메일을 열어 다시 달 수 있다.
            }
            try {
              if (okTags.length > 0) await updateMailThreadAttrs(key, { addTags: okTags });
              await requestMailAutoTags([key]);
            } catch {
              // 태그는 나중에 메일을 열어 다시 달 수 있다.
            }
          }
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
        setPriority('normal');
        setTags([]);
        onSentThread?.();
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
  }, [
    attachments,
    body,
    draftKey,
    onSent,
    onSentThread,
    picked,
    priority,
    readOnly,
    subject,
    tags,
    to,
    operatorWireAlias,
  ]);

  // 목록을 아직 못 읽었으면 고른 담당만이라도 칸으로 보여 준다(mayor가 바로 보이게 · 안 보이는 받는 사람이 없게).
  const shownRecipients = useMemo<Recipient[]>(() => {
    const known = new Set(recipients.map((r) => r.template));
    const extra = [...picked]
      .filter((t) => !known.has(t))
      .map((template) => ({ template, label: stripPackPrefix(template, RECIPIENT_PACK) }));
    return extra.length === 0 ? recipients : [...recipients, ...extra];
  }, [recipients, picked]);

  const canSend =
    !readOnly &&
    viewingAs.isOperator &&
    (picked.size > 0 || to.trim().length > 0) &&
    body.trim().length > 0 &&
    !sending;

  // 단축키 Cmd+Enter(윈도 Ctrl+Enter): 받는 사람·제목·본문 어디서든 보내기(ca-6q7js).
  // 전에는 답장 칸에만 있어 새 메일 창에서는 눌러도 아무 일이 없었다. 한글 조합 중이면 조합이 끝난 뒤 보낸다.
  const sendKeys = useSendShortcut(() => {
    if (canSend) void onSend();
  });
  // 커서가 글 칸 밖에 있어도(전달 창을 열자마자 · 받는 사람·사진 첨부를 누른 뒤) 창이 열려 있으면 보낸다(ca-0gata1).
  // document에서 받아 뒤 메일 패널(window에서 듣는 답장 보내기)보다 먼저 처리한다.
  useWindowSendShortcut(
    open,
    () => {
      if (canSend) void onSend();
    },
    'document',
  );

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
            title={readOnly ? READ_ONLY_CONTROL_TITLE : MAIL_COMPOSE.sendTitle}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            onClick={() => void onSend()}
          >
            {sending ? MAIL_COMPOSE.sending : MAIL_COMPOSE.send}
            <ShortcutKey keys={sendShortcutLabel()} />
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
            {shownRecipients.length > 0 && (
              <ul
                className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                aria-label={MAIL_COMPOSE.recipients}
              >
                {shownRecipients.map((r) => {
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
                          onChange={(e) => {
                            touchedRef.current = true;
                            setPicked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(r.template);
                              else next.delete(r.template);
                              return next;
                            });
                          }}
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
              {...sendKeys}
              placeholder={MAIL_COMPOSE.toPlaceholder}
              className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none transition-colors"
            />
          </div>
        </Field>
        <Field label={MAIL_COMPOSE.subject} variant="form">
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            {...sendKeys}
            maxLength={200}
            placeholder={MAIL_COMPOSE.subjectAuto}
            className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none transition-colors"
          />
        </Field>
        <AttachmentDrop attachments={attachments} onChange={setAttachments} disabled={readOnly}>
          <Field label={MAIL_COMPOSE.body} variant="form">
            <textarea
              ref={bodyRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              {...sendKeys}
              rows={10}
              maxLength={16 * 1024}
              className="w-full bg-surface-tint border border-rule rounded-sm px-3 py-2 text-body text-fg focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40 resize-y"
            />
          </Field>
        </AttachmentDrop>
        <div
          data-testid="compose-thread-attrs"
          className="flex flex-wrap items-center gap-2 border-t border-rule pt-3"
        >
          <PriorityButton
            priority={priority}
            threadCount={1}
            open={priorityOpen}
            onOpenChange={(o) => {
              setPriorityOpen(o);
              if (o) setTagPickerOpen(false);
            }}
            onPick={setPriority}
            disabled={readOnly}
            showLabel
          />
          {tags.map((t) => (
            <TagChip
              key={t}
              tag={t}
              onRemove={() => setTags((prev) => prev.filter((x) => x !== t))}
            />
          ))}
          <AddTagButton
            known={knownTags}
            selected={tags}
            open={tagPickerOpen}
            onOpenChange={(o) => {
              setTagPickerOpen(o);
              if (o) setPriorityOpen(false);
            }}
            onToggle={(t, on) =>
              setTags((prev) =>
                on
                  ? [...prev.filter((x) => x.toLowerCase() !== t.toLowerCase()), t]
                  : prev.filter((x) => x.toLowerCase() !== t.toLowerCase()),
              )
            }
            disabled={readOnly}
          />
          <span className="text-label text-fg-faint">{MAIL_TAGS.composeHint}</span>
        </div>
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
