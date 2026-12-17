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
import { sendSupervisorMail } from '../../supervisor/mailWrites';
import { Button } from '../Button';
import { Field } from '../Field';
import { Modal } from '../Modal';
import { StatusBadge } from '../StatusBadge';
import { MAIL_COMPOSE } from '../../lib/ko/mail';

// 받는 사람 칸 예시. 실제 담당 별칭이라 영어 그대로 둔다.
const TO_ALIAS_EXAMPLES = ['mayor', 'mechanic', 'scix-worker'].join(', ');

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
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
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
    try {
      await sendSupervisorMail({ to, subject, body }, operatorWireAlias);
      onSent();
    } catch (err) {
      setError(formatApiError(err, MAIL_COMPOSE.sendFailed));
    } finally {
      setSending(false);
    }
  }, [body, onSent, readOnly, subject, to, operatorWireAlias]);

  const canSend =
    !readOnly &&
    viewingAs.isOperator &&
    to.length > 0 &&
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
          <input
            type="text"
            autoFocus
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder={MAIL_COMPOSE.toPlaceholder(TO_ALIAS_EXAMPLES)}
            className="w-full bg-transparent border-0 border-b border-rule pb-1 text-body text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none transition-colors"
          />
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
