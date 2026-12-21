import { useEffect, useMemo, useRef, useState } from 'react';
import { MAIL_TAGS } from '../../lib/ko/mail';
import { cleanMailTag, isValidMailTag } from '../../lib/mailTags';
import { Floating, usePopoverDismiss } from './MailPriority';

/**
 * Topic tags on a conversation (plasmacity ca-b69dn · 시안4): keywords about what
 * the mail is about, never its stage. A chip filters the list when clicked and,
 * where it can be removed, carries a × .
 */
export function TagChip({
  tag,
  active = false,
  auto = false,
  onClick,
  onRemove,
  removeLabel,
  disabled = false,
}: {
  tag: string;
  /** Label of the × when it does something other than remove the tag. */
  removeLabel?: string;
  active?: boolean;
  auto?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  disabled?: boolean;
}) {
  return (
    <span
      className={`inline-flex max-w-[12rem] items-center gap-1 rounded-full border px-2 py-px text-label ${
        active ? 'border-fg bg-fg text-surface' : 'border-rule bg-surface-tint text-fg-muted'
      }`}
    >
      <span aria-hidden="true" className={active ? 'text-surface' : 'text-fg-faint'}>
        {auto ? '◇' : '●'}
      </span>
      {onClick !== undefined ? (
        <button
          type="button"
          title={MAIL_TAGS.filterBy(tag)}
          aria-label={MAIL_TAGS.filterBy(tag)}
          onClick={(e) => {
            e.stopPropagation();
            onClick();
          }}
          className="truncate hover:underline focus-mark"
        >
          {tag}
        </button>
      ) : (
        <span className="truncate" title={auto ? MAIL_TAGS.auto : undefined}>
          {tag}
        </span>
      )}
      {onRemove !== undefined && (
        <button
          type="button"
          aria-label={removeLabel ?? MAIL_TAGS.remove(tag)}
          title={removeLabel ?? MAIL_TAGS.remove(tag)}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="-mr-0.5 leading-none text-fg-faint hover:text-fg focus-mark disabled:opacity-50"
        >
          ×
        </button>
      )}
    </span>
  );
}

/**
 * Find a tag or make a new one (시안4 ⑥): typing filters the tags in use, a name
 * that does not exist yet offers 「새 태그 만들기」, ✓ marks the conversation's tags
 * and clicking toggles them.
 */
export function TagPicker({
  known,
  counts,
  selected,
  onToggle,
  onClose,
  ignore,
}: {
  known: ReadonlyArray<string>;
  counts?: ReadonlyMap<string, number>;
  selected: ReadonlyArray<string>;
  onToggle: (tag: string, on: boolean) => void;
  onClose: () => void;
  ignore?: React.RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  usePopoverDismiss(true, ref, onClose, ignore);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const q = query.trim();
  const isOn = (t: string) => selected.some((s) => s.toLowerCase() === t.toLowerCase());
  const all = useMemo(() => {
    const out = [...known];
    for (const s of selected)
      if (!out.some((t) => t.toLowerCase() === s.toLowerCase())) out.push(s);
    return out;
  }, [known, selected]);
  const shown = useMemo(
    () => (q === '' ? all : all.filter((t) => t.toLowerCase().includes(q.toLowerCase()))),
    [all, q],
  );
  // A new tag must follow the server's rule (공백 빼고 8자 · 글자·숫자·공백·하이픈 ·
  // ca-fbrw6d); a name that breaks it shows the rule instead of 「새 태그 만들기」.
  const newName = cleanMailTag(q);
  const isNew =
    newName !== '' && !all.some((t) => t.toLowerCase() === newName.toLowerCase());
  const canCreate = isNew && isValidMailTag(newName);
  const breaksRule = isNew && !canCreate;
  const options: Array<{ tag: string; create: boolean }> = [
    ...shown.map((tag) => ({ tag, create: false })),
    ...(canCreate ? [{ tag: newName, create: true }] : []),
  ];
  const pick = (i: number) => {
    const o = options[i];
    if (o === undefined) return;
    onToggle(o.tag, o.create ? true : !isOn(o.tag));
    if (o.create) setQuery('');
  };
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={MAIL_TAGS.pickerLabel}
      onClick={(e) => e.stopPropagation()}
      className="w-72 rounded-md border border-rule bg-surface shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-rule px-3 py-2">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((i) => Math.min(i + 1, Math.max(0, options.length - 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(active);
            }
          }}
          maxLength={16}
          placeholder={MAIL_TAGS.search}
          aria-label={MAIL_TAGS.search}
          className="min-w-0 flex-1 bg-transparent text-body text-fg placeholder:text-fg-faint focus:outline-none"
        />
        <kbd className="rounded-sm border border-rule px-1 font-sans text-label text-fg-faint">
          L
        </kbd>
      </div>
      <ul role="listbox" aria-multiselectable="true" className="max-h-64 overflow-y-auto py-1">
        {options.length === 0 && !breaksRule && (
          <li className="px-3 py-1.5 text-label text-fg-faint italic">{MAIL_TAGS.none}</li>
        )}
        {options.map((o, i) => (
          <li key={`${o.create ? 'new:' : ''}${o.tag}`}>
            <button
              type="button"
              role="option"
              aria-selected={!o.create && isOn(o.tag)}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(i)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-body text-fg ${
                i === active ? 'bg-surface-tint' : ''
              }`}
            >
              {o.create ? (
                <span className="text-fg-muted">{MAIL_TAGS.create(o.tag)}</span>
              ) : (
                <>
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm border text-[10px] ${
                      isOn(o.tag) ? 'border-fg bg-fg text-surface' : 'border-rule'
                    }`}
                  >
                    {isOn(o.tag) ? '✓' : ''}
                  </span>
                  <span className="flex-1 truncate">{o.tag}</span>
                  {counts?.get(o.tag) !== undefined && (
                    <span className="tnum text-label text-fg-faint">{counts.get(o.tag)}</span>
                  )}
                </>
              )}
            </button>
          </li>
        ))}
        {breaksRule && (
          <li role="note" className="px-3 py-1.5 text-label text-fg-muted">
            {MAIL_TAGS.rule}
          </li>
        )}
      </ul>
    </div>
  );
}

/** 「＋ 태그」 button with its picker. */
export function AddTagButton({
  known,
  counts,
  selected,
  onToggle,
  open,
  onOpenChange,
  disabled = false,
  align = 'left',
}: {
  known: ReadonlyArray<string>;
  counts?: ReadonlyMap<string, number>;
  selected: ReadonlyArray<string>;
  onToggle: (tag: string, on: boolean) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  align?: 'left' | 'right';
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex">
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="L"
        title={MAIL_TAGS.addTitle}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
        className="inline-flex items-center gap-1 rounded-full border border-dashed border-rule px-2 py-px text-label text-fg-muted hover:text-fg focus-mark disabled:opacity-50"
      >
        {MAIL_TAGS.add}
        <kbd className="font-sans text-fg-faint">L</kbd>
      </button>
      {open && (
        <Floating anchor={btnRef} align={align}>
          <TagPicker
            known={known}
            {...(counts !== undefined ? { counts } : {})}
            selected={selected}
            ignore={btnRef}
            onToggle={onToggle}
            onClose={() => onOpenChange(false)}
          />
        </Floating>
      )}
    </span>
  );
}
