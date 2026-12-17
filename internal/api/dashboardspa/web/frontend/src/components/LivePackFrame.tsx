import { useCallback, useEffect, useRef, useState } from 'react';
import { useRefreshOnChange } from '../hooks/liveRefresh';
import { PACK_TAB } from '../lib/ko/packTab';
import { useOptionalRunSummary } from '../runs/runSummarySubscription';

// A pack's document frame that follows the city: when beads change (the
// App-level run-summary subscription refreshed) the document is read again —
// the supervisor runs the pack script on each read, so at most once per
// PACK_FRAME_LIVE_MIN_MS. The new read loads in a hidden frame and replaces
// the shown one only when it has loaded, so the screen never blanks. The
// frame's own scroll cannot be kept (sandboxed, opaque origin), so while the
// pointer is over the frame — someone is reading it — the swap waits and a
// 「새 내용 보기」 button offers it instead.

export const PACK_FRAME_LIVE_MIN_MS = 30_000;

export function LivePackFrame({
  frameKey,
  src,
  title,
  sandbox,
  className,
  onLoad,
}: {
  /** Changing this replaces the frame at once (tab switch, 새로 고침). */
  frameKey: string;
  src: string;
  title: string;
  sandbox: string;
  /** Size/placement of the frame box. */
  className: string;
  onLoad?: () => void;
}) {
  const genRef = useRef(0);
  const [shown, setShown] = useState(0);
  const [pending, setPending] = useState<number | null>(null);
  const [waiting, setWaiting] = useState(false);
  const engagedRef = useRef(false);

  useEffect(() => {
    // A deliberate replacement drops any live read still loading.
    setPending(null);
    setWaiting(false);
  }, [frameKey]);

  const startLiveRead = useCallback(() => {
    setWaiting(false);
    genRef.current += 1;
    setPending(genRef.current);
  }, []);
  const requestLiveRead = useCallback(() => {
    if (engagedRef.current) {
      setWaiting(true);
      return;
    }
    startLiveRead();
  }, [startLiveRead]);

  const runSummary = useOptionalRunSummary();
  useRefreshOnChange(runSummary?.source, requestLiveRead, PACK_FRAME_LIVE_MIN_MS);

  // Oldest first, so promoting the pending frame never moves a DOM node
  // (moving an iframe reloads it).
  const gens = pending === null ? [shown] : [shown, pending];
  return (
    <div
      className={`relative ${className}`}
      data-live-pack-frame=""
      onMouseEnter={() => {
        engagedRef.current = true;
      }}
      onMouseLeave={() => {
        engagedRef.current = false;
      }}
    >
      {gens.map((gen) => {
        const visible = gen === shown;
        return (
          <iframe
            key={`${frameKey}:${gen}`}
            title={title}
            src={src}
            sandbox={sandbox}
            {...(visible ? {} : { 'aria-hidden': true, tabIndex: -1 })}
            onLoad={() => {
              if (!visible) {
                setShown(gen);
                setPending((current) => (current === gen ? null : current));
              }
              onLoad?.();
            }}
            className={`absolute inset-0 block h-full w-full border-0 bg-white ${
              visible ? '' : 'invisible pointer-events-none'
            }`}
          />
        );
      })}
      {waiting && (
        <button
          type="button"
          onClick={startLiveRead}
          className="absolute right-3 top-3 rounded-sm border border-rule bg-surface px-3 py-1 text-label text-fg shadow-sm focus-mark hover:bg-surface-tint"
        >
          {PACK_TAB.liveWaiting}
        </button>
      )}
    </div>
  );
}
