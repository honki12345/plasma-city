import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { MAIL_ATTACH } from '../../lib/ko/mail';

export interface LightboxImage {
  url: string;
  path: string;
}

/**
 * 메일 첨부 사진 크게 보기(훈기님 요청 ca-c5b2o · A안).
 * 미리보기를 누르면 메일 화면 위에 바로 열린다: 그림은 화면 폭에 맞추되 원본보다 키우지 않고,
 * 세로로 긴 그림은 창 안에서 굴려 끝까지 읽는다. 여러 장이면 ← →(버튼·글자판)로 넘기고,
 * Esc·그림 바깥을 누르면 닫힌다. 위쪽 띠에 「새 탭에서 원본 열기」.
 */
export function ImageLightbox({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: ReadonlyArray<LightboxImage>;
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = images.length;
  const current = images[Math.min(Math.max(index, 0), count - 1)];
  const hasPrev = index > 0;
  const hasNext = index < count - 1;

  // 연 동안 글자판은 이 창 몫이다: 창 뒤 메일 화면의 단축키(C·Esc 등)와 「크게 보기」 창의 Esc가
  // 함께 움직이지 않게 window 잡기 단계에서 먼저 받고 더 퍼지지 않게 한다(기본 동작 — Tab 이동 등 — 은 그대로).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && hasPrev) {
        e.preventDefault();
        onIndexChange(index - 1);
      } else if (e.key === 'ArrowRight' && hasNext) {
        e.preventDefault();
        onIndexChange(index + 1);
      }
    };
    window.addEventListener('keydown', onKey, /* capture */ true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [index, hasPrev, hasNext, onClose, onIndexChange]);

  // 열면 「닫기」에 초점, 닫으면 누른 미리보기로 초점을 돌려준다.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  // 다음 그림으로 넘기면 맨 위부터 본다.
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [index]);

  if (current === undefined) return null;
  const name = current.path.split('/').pop() ?? MAIL_ATTACH.inMail;
  const barButton =
    'shrink-0 text-label text-white/80 hover:text-white border border-white/30 rounded-sm px-2 py-1 hover:bg-white/10 focus-mark transition-colors duration-150 ease-out';
  const sideButton =
    'absolute top-1/2 -translate-y-1/2 z-[1] w-11 h-11 rounded-full bg-black/55 text-white text-xl leading-none hover:bg-black/75 focus-mark transition-colors duration-150 ease-out';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      className="fixed inset-0 z-[70] flex flex-col bg-black/85"
    >
      <div className="shrink-0 flex items-center gap-3 px-4 py-2.5 border-b border-white/15 bg-black">
        <h2 id={headingId} className="min-w-0 truncate text-body text-white" title={current.path}>
          <span className="sr-only">{MAIL_ATTACH.viewerHeading} · </span>
          {name}
        </h2>
        {count > 1 && (
          <span className="shrink-0 text-label text-white/70 tnum">
            {MAIL_ATTACH.viewerPosition(index + 1, count)}
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          <a href={current.url} target="_blank" rel="noreferrer" className={barButton}>
            {MAIL_ATTACH.openOriginal}
          </a>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={MAIL_ATTACH.viewerCloseAria}
            className={barButton}
          >
            {MAIL_ATTACH.viewerClose}
          </button>
        </span>
      </div>
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          data-testid="mail-image-viewer-scroll"
          onClick={(e) => {
            // 그림 바깥(어두운 바탕)을 누르면 닫는다. 그림을 누르는 것은 아무 일도 하지 않는다.
            if (e.target === e.currentTarget) onClose();
          }}
          className="h-full overflow-y-auto overscroll-contain px-4 sm:px-16 py-4 flex flex-col items-center"
        >
          <img
            key={current.url}
            src={current.url}
            alt={name}
            className="block max-w-full h-auto bg-surface-tint"
          />
        </div>
        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => onIndexChange(index - 1)}
              disabled={!hasPrev}
              aria-label={MAIL_ATTACH.viewerPrev}
              title={MAIL_ATTACH.viewerPrev}
              className={`${sideButton} left-3 disabled:opacity-30 disabled:pointer-events-none`}
            >
              ←
            </button>
            <button
              type="button"
              onClick={() => onIndexChange(index + 1)}
              disabled={!hasNext}
              aria-label={MAIL_ATTACH.viewerNext}
              title={MAIL_ATTACH.viewerNext}
              className={`${sideButton} right-3 disabled:opacity-30 disabled:pointer-events-none`}
            >
              →
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
