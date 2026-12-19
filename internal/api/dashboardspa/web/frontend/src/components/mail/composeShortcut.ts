/** 글을 쓰는 곳(입력칸·글상자·고르기·편집 가능한 영역)에서 누른 키인가. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** 다른 창(카드 자세히 보기·크게 보기 등)이 화면을 덮고 있는가 — 그 위에 새 메일 창을 겹쳐 열지 않는다. */
function dialogOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector('[aria-modal="true"]') !== null;
}

/**
 * 새 메일 단축키 C. 다른 키와 함께 누르면(Cmd+C 복사 등) 아니다. 한글 자판에서도
 * 같은 자리 키(ㅊ)로 되게 글자 대신 키 자리(KeyC)도 본다. 메일 탭과 다른 탭이 같은 규칙을 쓴다(ca-nk2jx).
 */
export function isComposeShortcut(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.repeat || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (isTypingTarget(e.target)) return false;
  if (dialogOpen()) return false;
  return e.code === 'KeyC' || e.key === 'c' || e.key === 'C';
}
