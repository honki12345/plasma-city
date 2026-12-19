import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MAIL_PRIORITY } from '../../lib/ko/mail';
import { MAIL_PRIORITIES, type MailPriority } from '../../supervisor/mailThreadAttrs';

/**
 * Conversation urgency, Linear style (plasmacity ca-b69dn · 시안4): a shape, not a
 * colour — urgent is a filled square with 「!」, high / normal / low are three bars
 * with 3 / 2 / 1 of them filled. Readable in greyscale (DESIGN.md §States).
 */
export function PriorityIcon({
  priority,
  className = '',
}: {
  priority: MailPriority;
  className?: string;
}) {
  if (priority === 'urgent') {
    return (
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        aria-hidden="true"
        data-priority="urgent"
        className={`shrink-0 ${className}`}
      >
        <rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="currentColor" />
        <rect x="7.1" y="4" width="1.8" height="5.2" rx="0.6" className="fill-surface" />
        <rect x="7.1" y="10.4" width="1.8" height="1.8" rx="0.6" className="fill-surface" />
      </svg>
    );
  }
  const filled = priority === 'high' ? 3 : priority === 'normal' ? 2 : 1;
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      data-priority={priority}
      className={`shrink-0 ${className}`}
    >
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={2 + i * 4.5}
          y={10 - i * 3.5}
          width="3"
          height={4 + i * 3.5}
          rx="0.8"
          fill="currentColor"
          opacity={i < filled ? 1 : 0.22}
        />
      ))}
    </svg>
  );
}

/** Close a popover on a click outside it or on Escape. */
export function usePopoverDismiss(
  open: boolean,
  ref: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  ignore?: React.RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (ignore?.current?.contains(e.target) === true) return;
      if (ref.current !== null && !ref.current.contains(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, ref, onClose, ignore]);
}

/**
 * A popover drawn over the page at the anchor's position (a portal), so a table
 * row's overflow never clips it. It follows the anchor on scroll and resize.
 */
export function Floating({
  anchor,
  align = 'left',
  children,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  align?: 'left' | 'right';
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = anchor.current;
      if (el === null) return;
      const r = el.getBoundingClientRect();
      const w = boxRef.current?.offsetWidth ?? 0;
      const h = boxRef.current?.offsetHeight ?? 0;
      const want = align === 'right' ? r.right - w : r.left;
      const left = Math.max(8, Math.min(want, window.innerWidth - w - 8));
      // Below the anchor; above it when there is no room below.
      const below = r.bottom + 4;
      const top = below + h > window.innerHeight - 8 && r.top - h - 4 > 8 ? r.top - h - 4 : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor, align]);
  if (typeof document === 'undefined') return null;
  // Before the first measure the box is see-through, not visibility:hidden — a
  // hidden box can't take focus, so a picker that focuses its search field on
  // mount (TagPicker after L) would lose the caret and the typed text.
  return createPortal(
    <div
      ref={boxRef}
      className="fixed z-[60]"
      style={
        pos === null
          ? { opacity: 0, pointerEvents: 'none', top: 0, left: 0 }
          : { top: pos.top, left: pos.left }
      }
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * The four levels as a menu (시안4 ③): icon · name · digit, ✓ on the current one,
 * and below them what the change reaches. Digits 1–4 pick, arrows move, Enter
 * picks, Escape closes.
 */
export function PriorityMenu({
  current,
  threadCount,
  onPick,
  onClose,
  ignore,
}: {
  current: MailPriority;
  threadCount: number;
  onPick: (p: MailPriority) => void;
  onClose: () => void;
  /** The opener: a click on it toggles instead of counting as 「outside」. */
  ignore?: React.RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(() => Math.max(0, MAIL_PRIORITIES.indexOf(current)));
  usePopoverDismiss(true, ref, onClose, ignore);
  // Keys work while the menu is open wherever focus is (it opens from the P key
  // or a click on the icon): 1–4 pick, arrows move, Enter picks.
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const digit = Number(e.key);
      const byCode = /^Digit([1-4])$/.exec(e.code)?.[1];
      const n = Number.isInteger(digit) && digit >= 1 && digit <= 4 ? digit : Number(byCode ?? NaN);
      if (n >= 1 && n <= MAIL_PRIORITIES.length) {
        e.preventDefault();
        e.stopPropagation();
        const p = MAIL_PRIORITIES[n - 1];
        if (p !== undefined) onPick(p);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((i) => (i + 1) % MAIL_PRIORITIES.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((i) => (i + MAIL_PRIORITIES.length - 1) % MAIL_PRIORITIES.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const p = MAIL_PRIORITIES[activeRef.current];
        if (p !== undefined) onPick(p);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onPick]);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={MAIL_PRIORITY.menuLabel}
      tabIndex={-1}
      onClick={(e) => e.stopPropagation()}
      className="w-64 rounded-md border border-rule bg-surface py-1 shadow-lg focus:outline-none"
    >
      <p className="flex items-center justify-between px-3 py-1.5 text-label text-fg-faint">
        <span>{MAIL_PRIORITY.change}</span>
        <kbd className="rounded-sm border border-rule px-1 font-sans text-label">P</kbd>
      </p>
      {MAIL_PRIORITIES.map((p, i) => (
        <button
          key={p}
          type="button"
          role="menuitemradio"
          aria-checked={p === current}
          onMouseEnter={() => setActive(i)}
          onClick={() => onPick(p)}
          className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-body text-fg ${
            i === active ? 'bg-surface-tint' : ''
          }`}
        >
          <PriorityIcon priority={p} className="text-fg" />
          <span className="flex-1">{MAIL_PRIORITY.label(p)}</span>
          {p === current && (
            <span aria-hidden="true" className="text-fg-muted">
              ✓
            </span>
          )}
          <span className="tnum text-label text-fg-faint">{i + 1}</span>
        </button>
      ))}
      <p className="mt-1 border-t border-rule px-3 pt-1.5 pb-1 text-label text-fg-faint">
        {MAIL_PRIORITY.appliesTo(threadCount)}
      </p>
    </div>
  );
}

/**
 * The icon as a button that opens the menu (list rows, the opened mail, new mail).
 * `open` / `onOpenChange` let the page open it from the P key.
 */
export function PriorityButton({
  priority,
  threadCount,
  onPick,
  open,
  onOpenChange,
  disabled = false,
  showLabel = false,
  align = 'left',
  children,
}: {
  priority: MailPriority;
  threadCount: number;
  onPick: (p: MailPriority) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  showLabel?: boolean;
  align?: 'left' | 'right';
  children?: ReactNode;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex">
      <button
        ref={btnRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={MAIL_PRIORITY.buttonTitle(priority)}
        aria-keyshortcuts="P"
        title={MAIL_PRIORITY.buttonTitle(priority)}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
        className={`inline-flex items-center gap-1.5 rounded-sm text-fg-muted hover:text-fg focus-mark disabled:opacity-50 ${
          showLabel ? 'border border-rule px-2 py-1 text-body' : 'p-0.5'
        }`}
      >
        <PriorityIcon
          priority={priority}
          className={priority === 'normal' && !showLabel ? 'opacity-60' : ''}
        />
        {showLabel && <span className="text-fg">{MAIL_PRIORITY.label(priority)}</span>}
        {showLabel && (
          <span aria-hidden="true" className="text-label text-fg-faint">
            ▾
          </span>
        )}
        {children}
      </button>
      {open && (
        <Floating anchor={btnRef} align={align}>
          <PriorityMenu
            current={priority}
            threadCount={threadCount}
            ignore={btnRef}
            onClose={() => onOpenChange(false)}
            onPick={(p) => {
              onOpenChange(false);
              onPick(p);
            }}
          />
        </Floating>
      )}
    </span>
  );
}
