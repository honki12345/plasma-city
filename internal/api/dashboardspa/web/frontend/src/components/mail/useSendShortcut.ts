import { useCallback, useEffect, useRef } from 'react';
import type { CompositionEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Cmd+Enter (Mac) · Ctrl+Enter (Windows) pressed without Alt/Shift. Plain Enter
 * (a new line) never matches.
 */
export function isSendCombo(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
}

/** The key press arrives while a Hangul (IME) syllable is still being composed. */
export function isImeComposing(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229;
}

/**
 * 보내기 단축키 Cmd+Enter(맥) · Ctrl+Enter(윈도) for a mail text box
 * (plasmacity ca-6q7js).
 *
 * Typing Korean, the last syllable is still being composed when Cmd+Enter is
 * pressed, so the browser reports that key press as composing (isComposing ·
 * keyCode 229) and its text is not in the box yet. The old answer box dropped
 * such a press — which is every Cmd+Enter for someone who writes in Korean. Here
 * the press is remembered and the mail goes out as soon as composition ends
 * (compositionend), with the finished syllable in the text.
 *
 * Spread the returned handlers on the text box (textarea or input). `send` is
 * read at call time, so it always sees the latest text.
 */
export function useSendShortcut(send: () => void) {
  const sendRef = useRef(send);
  sendRef.current = send;
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const fireSoon = useCallback(() => {
    // After the text change of this event has rendered, so `send` sees it.
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      sendRef.current();
    }, 0);
  }, []);

  const onKeyDown = useCallback((e: ReactKeyboardEvent<HTMLElement>) => {
    const native = e.nativeEvent;
    if (!isSendCombo(native)) return;
    e.preventDefault();
    if (isImeComposing(native)) {
      pending.current = true;
      return;
    }
    pending.current = false;
    sendRef.current();
  }, []);

  const onCompositionEnd = useCallback(
    (_e: CompositionEvent<HTMLElement>) => {
      if (!pending.current) return;
      pending.current = false;
      fireSoon();
    },
    [fireSoon],
  );

  // Some browsers end the composition without a compositionend we can see
  // (focus moved, IME cancelled): the next plain key press clears the wish.
  const onKeyUp = useCallback((e: ReactKeyboardEvent<HTMLElement>) => {
    if (!pending.current) return;
    const native = e.nativeEvent;
    if (native.key === 'Meta' || native.key === 'Control' || native.key === 'Enter') return;
    if (!isImeComposing(native)) pending.current = false;
  }, []);

  return { onKeyDown, onCompositionEnd, onKeyUp };
}
