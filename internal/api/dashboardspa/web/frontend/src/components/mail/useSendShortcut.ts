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

/**
 * 보내기 단축키를 글 칸 하나가 아니라 창 전체에서 받는다(plasmacity ca-0gata1).
 *
 * 전달 창을 열자마자, 받는 사람 칸을 누른 뒤, 사진 첨부 버튼을 누른 뒤처럼 커서가 글 칸 밖에 있으면
 * 글 칸에 붙은 useSendShortcut이 누름을 못 받아 Cmd+Enter가 아무 일도 안 했다. `active`인 동안
 * `target`(document 또는 window)에서 Cmd/Ctrl+Enter를 받아 보낸다.
 *
 * 글 칸이 이미 받은 누름(useSendShortcut가 preventDefault — 한글 조합 중 누름 포함)은 건너뛴다:
 * 한 번 누름에 두 번 보내지 않고, 조합이 끝난 뒤 보내기는 글 칸 쪽이 맡는다. 받은 누름은
 * preventDefault로 표시해 뒤에서 듣는 곳(새 메일 창 뒤의 메일 패널)이 다시 보내지 않게 한다.
 */
export function useWindowSendShortcut(
  active: boolean,
  send: () => void,
  target: 'document' | 'window' = 'window',
) {
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!active) return;
    const where: Document | Window = target === 'document' ? document : window;
    const onKey = (e: Event) => {
      const ke = e as KeyboardEvent;
      if (ke.defaultPrevented || !isSendCombo(ke) || isImeComposing(ke)) return;
      ke.preventDefault();
      sendRef.current();
    };
    where.addEventListener('keydown', onKey);
    return () => where.removeEventListener('keydown', onKey);
  }, [active, target]);
}
