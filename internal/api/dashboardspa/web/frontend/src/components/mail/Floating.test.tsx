import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { Floating } from './MailPriority';

// 검증 ca-op83qe(PR #76): L 키로 연 태그 고르기 창의 검색칸에 커서가 안 들어갔다.
// Floating 이 자리를 재기 전 첫 그림을 visibility:hidden 으로 그려, 그 안에서 열리자마자
// focus() 하는 칸(TagPicker)이 포커스를 못 받았다. 첫 그림도 포커스를 받을 수 있어야 한다.

afterEach(cleanup);

function Host({ onFocusAttempt }: { onFocusAttempt: (box: HTMLElement | null) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <div>
      <button ref={anchor} type="button">
        anchor
      </button>
      <Floating anchor={anchor}>
        <Child onFocusAttempt={onFocusAttempt} />
      </Floating>
    </div>
  );
}

function Child({ onFocusAttempt }: { onFocusAttempt: (box: HTMLElement | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    onFocusAttempt(ref.current?.parentElement ?? null);
  }, [onFocusAttempt]);
  return <input ref={ref} aria-label="search" />;
}

describe('Floating', () => {
  it('is never visibility:hidden when its child focuses on mount', () => {
    const seen: string[] = [];
    const { getByLabelText } = render(
      <Host onFocusAttempt={(box) => seen.push(box?.style.visibility ?? '')} />,
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((v) => v !== 'hidden')).toBe(true);
    expect(document.activeElement).toBe(getByLabelText('search'));
  });
});
