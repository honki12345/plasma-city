import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { MAIL_COMPOSE } from '../../lib/ko/mail';
import { Floating, usePopoverDismiss } from './MailPriority';

/** 받을 수 있는 담당 하나. */
export interface RecipientOption {
  /** 메일 받는 사람 값(담당 이름 전체, 예 inbox.mayor). */
  template: string;
  /** 화면에 보이는 이름(팩 접두사 없이, 예 mayor). */
  label: string;
}

/** 텍스트 칸에 넣는 키 처리(보내기 단축키 등) — 새 메일 창의 다른 칸과 같게 받는다. */
type TextKeys = {
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
  onKeyUp: (e: ReactKeyboardEvent<HTMLElement>) => void;
  onCompositionEnd: (e: React.CompositionEvent<HTMLElement>) => void;
};

/**
 * 새 메일 「받는 사람」 칸(훈기님 A안 · ca-oh1ip3): 평소에는 고른 담당만 작은 칩 한 줄로 보이고,
 * 「＋ 담당 추가」를 누르면 아직 안 고른 담당 목록과 직접 입력 칸이 작은 목록으로 펼쳐진다.
 * 고르면 목록이 닫히고 칩이 붙는다(× 로 빼기). 담당 10개를 늘 펼쳐 세 줄을 차지하던 것을 한 줄로 줄인다.
 */
export function RecipientPicker({
  options,
  picked,
  onAdd,
  onRemove,
  typed,
  onTypedChange,
  textKeys,
}: {
  /** 목록에 올릴 담당(고른 것 포함). */
  options: ReadonlyArray<RecipientOption>;
  /** 고른 받는 사람(담당 이름 전체). 순서대로 칩이 붙는다. */
  picked: ReadonlyArray<string>;
  onAdd: (template: string) => void;
  onRemove: (template: string) => void;
  /** 펼친 목록의 직접 입력 칸 값(아직 칩으로 안 붙은 이름). */
  typed: string;
  onTypedChange: (value: string) => void;
  textKeys?: TextKeys;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const labelOf = useCallback(
    (template: string) => options.find((o) => o.template === template)?.label ?? template,
    [options],
  );

  return (
    <div
      role="group"
      aria-label={MAIL_COMPOSE.recipients}
      className="flex min-h-8 flex-wrap items-center gap-1.5 border-b border-rule pb-1.5"
    >
      {picked.map((template) => {
        const label = labelOf(template);
        return (
          <span
            key={template}
            title={template}
            data-testid="compose-recipient"
            data-template={template}
            className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-accent bg-accent/10 py-0.5 pl-2.5 pr-1.5 text-label font-semibold text-accent"
          >
            <span className="truncate">{label}</span>
            <button
              type="button"
              aria-label={MAIL_COMPOSE.removeRecipient(label)}
              title={MAIL_COMPOSE.removeRecipient(label)}
              onClick={() => onRemove(template)}
              className="leading-none text-accent/70 hover:text-accent focus-mark"
            >
              ×
            </button>
          </span>
        );
      })}
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={MAIL_COMPOSE.addRecipientTitle}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="inline-flex items-center gap-1 rounded-full border border-dashed border-rule px-2.5 py-0.5 text-label text-fg-muted hover:border-fg-muted hover:text-fg focus-mark"
      >
        {MAIL_COMPOSE.addRecipient}
      </button>
      {open && (
        <Floating anchor={btnRef}>
          <RecipientMenu
            options={options}
            picked={picked}
            ignore={btnRef}
            typed={typed}
            onTypedChange={onTypedChange}
            onPick={(template) => {
              onAdd(template);
              onTypedChange('');
              setOpen(false);
              btnRef.current?.focus();
            }}
            onClose={() => {
              // 친 이름을 남긴 채 닫으면 안 보이는 받는 사람이 생기지 않게 칩으로 붙인다.
              const name = resolveTyped(options, typed);
              if (name !== null) {
                onAdd(name);
                onTypedChange('');
              }
              setOpen(false);
            }}
            {...(textKeys !== undefined ? { textKeys } : {})}
          />
        </Floating>
      )}
    </div>
  );
}

/** 친 이름을 받는 사람 값으로: 담당 이름과 똑같으면 그 담당, 아니면 친 그대로(빈 칸이면 null). */
export function resolveTyped(
  options: ReadonlyArray<RecipientOption>,
  typed: string,
): string | null {
  const name = typed.trim();
  if (name === '') return null;
  const lower = name.toLowerCase();
  const exact = options.find(
    (o) => o.label.toLowerCase() === lower || o.template.toLowerCase() === lower,
  );
  return exact?.template ?? name;
}

/** 펼친 작은 목록: 아직 안 고른 담당 칩 + 목록에 없는 이름 직접 입력. */
function RecipientMenu({
  options,
  picked,
  typed,
  onTypedChange,
  onPick,
  onClose,
  ignore,
  textKeys,
}: {
  options: ReadonlyArray<RecipientOption>;
  picked: ReadonlyArray<string>;
  typed: string;
  onTypedChange: (value: string) => void;
  onPick: (template: string) => void;
  onClose: () => void;
  ignore: React.RefObject<HTMLElement | null>;
  textKeys?: TextKeys;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  usePopoverDismiss(true, ref, onClose, ignore);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const q = typed.trim().toLowerCase();
  const rest = useMemo(
    () => options.filter((o) => !picked.includes(o.template)),
    [options, picked],
  );
  // 이름을 치면 맞는 담당만 남긴다(「pl」 → planner).
  const shown = useMemo(
    () =>
      q === ''
        ? rest
        : rest.filter(
            (o) => o.label.toLowerCase().includes(q) || o.template.toLowerCase().includes(q),
          ),
    [rest, q],
  );

  /** Enter: 담당 이름과 똑같으면 그 담당, 아니면 친 이름 그대로 받는 사람에 붙인다. */
  const commitTyped = () => {
    const name = resolveTyped(options, typed);
    if (name !== null) onPick(name);
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={MAIL_COMPOSE.recipientPicker}
      onClick={(e) => e.stopPropagation()}
      className="w-80 rounded-md border border-rule bg-surface p-2 shadow-lg"
    >
      {shown.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={MAIL_COMPOSE.recipientOptions}>
          {shown.map((o) => (
            <li key={o.template}>
              <button
                type="button"
                title={o.template}
                onClick={() => onPick(o.template)}
                className="rounded-full border border-rule bg-surface px-2.5 py-0.5 text-label text-fg hover:border-fg-muted hover:bg-surface-tint focus-mark"
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-1 text-label italic text-fg-faint">
          {rest.length === 0 ? MAIL_COMPOSE.allPicked : MAIL_COMPOSE.noMatch}
        </p>
      )}
      <div className="mt-2 border-t border-rule pt-2">
        <input
          ref={inputRef}
          type="text"
          aria-label={MAIL_COMPOSE.toInput}
          value={typed}
          onChange={(e) => onTypedChange(e.target.value)}
          onKeyDown={(e) => {
            textKeys?.onKeyDown(e);
            if (e.defaultPrevented) return;
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              commitTyped();
            }
          }}
          {...(textKeys !== undefined
            ? { onKeyUp: textKeys.onKeyUp, onCompositionEnd: textKeys.onCompositionEnd }
            : {})}
          placeholder={MAIL_COMPOSE.toPlaceholder}
          className="w-full bg-transparent px-1 text-body text-fg placeholder:text-fg-faint focus:outline-none"
        />
      </div>
    </div>
  );
}
