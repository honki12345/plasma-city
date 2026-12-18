import { useEffect, useState } from 'react';
import { Button } from '../Button';
import { MAIL_REPLY_BUTTONS as T } from '../../lib/ko/mail';
import type { ReplyButtons as Buttons, ReplyChoice } from '../../lib/replyButtons';

/**
 * 결정 메일 답장 칸 위의 답 버튼(2026-12-18 훈기님 B안 · ca-7hno9). 묻는 담당이 적은 선택지(안)와
 * 자주 쓰는 답을 버튼으로 보이고, 누르면 한 번 확인한 뒤 그 글자 그대로 답장한다(글로 쓴 답장과 같은 한 통).
 */
export function ReplyButtons({
  buttons,
  disabled,
  sending,
  onSend,
  resetKey,
}: {
  buttons: Buttons;
  disabled: boolean;
  sending: boolean;
  onSend: (reply: string) => void;
  /** 다른 메일을 열면 고른 것을 지운다. */
  resetKey: string;
}) {
  const [picked, setPicked] = useState<ReplyChoice | null>(null);
  useEffect(() => setPicked(null), [resetKey]);

  const choiceButton = (c: ReplyChoice, quick: boolean) => (
    <Button
      key={`${quick ? 'q' : 'c'}:${c.reply}`}
      tone={c.recommended ? 'accent' : 'default'}
      size="md"
      disabled={disabled || sending}
      aria-pressed={picked?.reply === c.reply}
      title={c.note || undefined}
      onClick={() => setPicked(c)}
      className={`flex-col !items-start text-left ${picked?.reply === c.reply ? 'ring-2 ring-accent/60' : ''}`}
    >
      <span className="font-semibold">
        {c.label}
        {c.recommended && <span className="ml-1.5 text-label">{T.recommended}</span>}
      </span>
      {c.note !== '' && (
        <span className="text-label normal-case tracking-normal opacity-80">{c.note}</span>
      )}
    </Button>
  );

  return (
    <section aria-label={T.region} className="space-y-3 border border-rule rounded-sm p-3">
      <p className="text-label uppercase tracking-wider text-fg-faint">{T.title}</p>
      {buttons.choices.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={T.choices}>
          {buttons.choices.map((c) => choiceButton(c, false))}
        </div>
      )}
      {buttons.quick.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={T.quick}>
          {buttons.quick.map((c) => choiceButton(c, true))}
        </div>
      )}
      {picked !== null && (
        <div
          role="alertdialog"
          aria-label={T.confirmRegion}
          className="flex flex-wrap items-center gap-3 border-t border-rule pt-3"
        >
          <p className="text-body text-fg">{T.confirm(picked.reply)}</p>
          <Button
            tone="accent"
            size="sm"
            disabled={disabled || sending}
            onClick={() => onSend(picked.reply)}
          >
            {sending ? T.sending : T.send}
          </Button>
          <Button tone="quiet" size="sm" disabled={sending} onClick={() => setPicked(null)}>
            {T.cancel}
          </Button>
        </div>
      )}
    </section>
  );
}
