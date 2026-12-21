/**
 * 버튼 안 오른쪽에 붙이는 테두리 있는 작은 단축키 글자(「새 메일 [C]」 · ca-e9jtrp 시안 A).
 * 스크린리더에는 버튼의 aria-keyshortcuts로 이미 알리므로 글자 자체는 읽지 않게 숨긴다
 * (버튼 이름이 「새 메일 C」로 바뀌지 않게).
 */
export function ShortcutKey({ keys, className = '' }: { keys: string; className?: string }) {
  return (
    <kbd
      aria-hidden="true"
      data-shortcut-key={keys}
      className={`inline-flex items-center rounded-sm border border-current px-1 font-sans text-[0.6875rem] leading-[1.1rem] normal-case tracking-normal opacity-60 ${className}`}
    >
      {keys}
    </kbd>
  );
}

/** 맥이면 ⌘, 아니면 Ctrl — 보내기 단축키(Cmd+Enter · 윈도 Ctrl+Enter)를 보이는 글자. */
export function sendShortcutLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl↵';
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    '';
  return /mac|iphone|ipad/i.test(platform || navigator.userAgent) ? '⌘↵' : 'Ctrl↵';
}
