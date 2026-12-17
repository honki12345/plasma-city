import { useCallback, useEffect, useState } from 'react';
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
import { Button } from '../Button';
import { Field } from '../Field';
import { Modal } from '../Modal';
import { StatusBadge } from '../StatusBadge';
import { MAIL_COMPOSE } from '../../lib/ko/mail';

/** 체크박스에 올리는 담당: 규칙 팩(inbox)의 담당만. 도시 안쪽 담당(core.*)은 메일 받는 곳이 아니다. */
const RECIPIENT_PACK = 'inbox';
/** 처음에 체크해 두는 담당(늘 떠 있어 바로 읽는 입구). */
const DEFAULT_RECIPIENT_LABEL = 'mayor';

interface Recipient {
  /** 메일 받는 사람 값(담당 이름 전체, 예 inbox.mayor). */
  template: string;
  /** 화면에 보이는 이름(팩 접두사 없이, 예 mayor). */
  label: string;
  /** 지금 떠 있는지. */
  running: boolean;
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
      running: agent.running,
    });
  }
  return out;
}

interface ComposeModalProps {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}

export function ComposeModal({ open, onClose, onSent }: ComposeModalProps) {
  const { viewingAs } = useViewingAs();
  const readOnly = useReadOnly();
  const { operatorAlias: OPERATOR_ALIAS, operatorWireAlias } = useOperatorConfig();
  const [to, setTo] = useState('');
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    loadRecipients()
      .then((list) => {
        if (!alive) return;
        setRecipients(list);
        const first = list.find((r) => r.label === DEFAULT_RECIPIENT_LABEL);
        setPicked(first === undefined ? new Set() : new Set([first.template]));
      })
      .catch(() => {
        // 목록을 못 읽어도 직접 입력으로 보낼 수 있다.
        if (alive) setRecipients([]);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setPicked(new Set());
      setTo('');
      setSubject('');
      setBody('');
      setError(null);
    }
  }, [open]);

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
          await sendSupervisorMail({ to: target, subject, body }, operatorWireAlias);
          sentTo.push(target);
        } catch (err) {
          failed.push(target);
          firstError ??= err;
        }
      }
      if (failed.length === 0) {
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
  }, [body, onSent, picked, readOnly, subject, to, operatorWireAlias]);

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
      title={MAIL_COMPOSE.title}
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
              <ul className="space-y-1" aria-label={MAIL_COMPOSE.recipients}>
                {recipients.map((r) => (
                  <li key={r.template}>
                    <label className="flex items-baseline gap-2 text-body text-fg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={picked.has(r.template)}
                        onChange={(e) =>
                          setPicked((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(r.template);
                            else next.delete(r.template);
                            return next;
                          })
                        }
                      />
                      <span title={r.template}>{r.label}</span>
                      <span className="text-caption text-fg-muted">
                        {r.running ? MAIL_COMPOSE.statusRunning : MAIL_COMPOSE.statusOnDemand}
                      </span>
                    </label>
                  </li>
                ))}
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
        <Field label={MAIL_COMPOSE.subject} variant="form">
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={200}
            className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg focus:border-accent focus:outline-none transition-colors"
          />
        </Field>
        <Field label={MAIL_COMPOSE.body} variant="form">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={10}
            maxLength={16 * 1024}
            className="w-full bg-surface-tint border border-rule rounded-sm px-3 py-2 text-body text-fg focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40 resize-y"
          />
        </Field>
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
