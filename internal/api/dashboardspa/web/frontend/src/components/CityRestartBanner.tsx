import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { getActiveCity } from '../api/cityBase';
import { useNow } from '../contexts/NowContext';
import {
  CITY_STARTUP_PHASES,
  useCityRestart,
  type CityRestartState,
  type UseCityRestartOptions,
} from '../hooks/useCityRestart';
import { FRAME } from '../lib/ko/frame';

// ca-v9c8g — 관리자(supervisor)가 다시 뜨는 약 3분 동안 띄우는 안내.
// ca-3t3mww — 훈기님이 고른 시안 C(화면 덮개): 화면 전체를 어둡게 덮고 가운데 흰 상자에
// 원형 진행과 지금 단계·지난 시간을 보인다. 다 뜨면 「다시 연결됐어요 · 걸린 시간」을
// 잠깐 보인 뒤 덮개를 걷고 화면을 새로 고친다. 단계·시간 계산은 useCityRestart 그대로다.

/** 이 시간을 넘기면 「예상보다 오래 걸려요」로 바꾸고 관리자 기록을 보라고 한다. */
export const CITY_RESTART_SLOW_MS = 6 * 60_000;
/** 원형 진행이 한 바퀴 차는 기준 시간(「보통 3분」). 단계를 모를 때만 쓴다. */
export const CITY_RESTART_USUAL_MS = 3 * 60_000;
/** 다 뜬 뒤 「다시 연결됐어요」를 보이는 시간. 그다음 화면을 새로 고친다. */
export const CITY_RECOVERED_SHOW_MS = 2_000;

type DownState = Exclude<CityRestartState, { kind: 'up' }>;
type NoticeState = DownState | { kind: 'recovered'; tookMs: number };

function reloadPage(): void {
  window.location.reload();
}

export function CityRestartBanner(options: UseCityRestartOptions = {}) {
  const onRecovered = options.onRecovered ?? reloadPage;
  const onRecoveredRef = useRef(onRecovered);
  onRecoveredRef.current = onRecovered;
  const lastDownRef = useRef<DownState | null>(null);
  const [recovered, setRecovered] = useState<{ tookMs: number } | null>(null);

  const handleRecovered = useCallback(() => {
    const down = lastDownRef.current;
    setRecovered({ tookMs: down === null ? 0 : Math.max(0, Date.now() - down.since) });
  }, []);

  const state = useCityRestart(getActiveCity(), { onRecovered: handleRecovered });
  if (state.kind !== 'up') lastDownRef.current = state;

  // 메일 메뉴 등 화면별 capture 처리보다 먼저 등록한다. 브라우저의 Tab·버튼 기본 동작은 유지한다.
  const covered = useRef(false);
  useLayoutEffect(() => {
    covered.current = state.kind !== 'up' || recovered !== null;
  }, [state.kind, recovered]);
  useLayoutEffect(() => {
    const shield = (event: KeyboardEvent) => {
      if (covered.current) event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', shield, true);
    window.addEventListener('keyup', shield, true);
    return () => {
      window.removeEventListener('keydown', shield, true);
      window.removeEventListener('keyup', shield, true);
    };
  }, []);

  // 「다시 연결됐어요」를 잠깐 보인 뒤 원래 하던 일(기본: 화면 새로 고침)을 한다.
  useEffect(() => {
    if (recovered === null) return;
    const timer = window.setTimeout(() => {
      setRecovered(null);
      lastDownRef.current = null;
      onRecoveredRef.current();
    }, CITY_RECOVERED_SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [recovered]);

  if (state.kind !== 'up') return <CityRestartNotice state={state} />;
  if (recovered !== null) {
    return <CityRestartNotice state={{ kind: 'recovered', tookMs: recovered.tookMs }} />;
  }
  return null;
}

function clock(totalSec: number): string {
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function humanDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  return FRAME.minutesSeconds(Math.floor(totalSec / 60), totalSec % 60);
}

export function CityRestartNotice({ state }: { state: NoticeState }) {
  const now = useNow();

  if (state.kind === 'recovered') {
    return (
      <Overlay kind="recovered" role="status">
        <Ring fraction={1} tone="progress">
          <CheckMark />
        </Ring>
        <h2 className="text-title font-semibold text-fg">
          {FRAME.cityRecoveredTitle(humanDuration(state.tookMs))}
        </h2>
        <p className="text-label text-fg-muted">{FRAME.cityRecoveredSub}</p>
      </Overlay>
    );
  }

  const elapsedMs = Math.max(0, now - state.since);
  const elapsedSec = Math.floor(elapsedMs / 1000);

  if (state.kind === 'failed') {
    // 진짜 고장: 「고장 아님」·「보통 3분」을 쓰지 않고 관리자가 낸 오류를 그대로 보인다.
    return (
      <Overlay kind="failed" role="alert" tone="warn">
        <span
          aria-hidden="true"
          className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-warn text-headline font-semibold text-paper"
        >
          !
        </span>
        <h2 className="text-title font-semibold text-fg">{FRAME.cityInitFailedTitle}</h2>
        {state.error !== null ? (
          <pre className="whitespace-pre-wrap break-words rounded-sm bg-surface-tint px-3 py-2 text-left font-mono text-label text-fg">
            {state.error}
          </pre>
        ) : null}
        <p className="text-label text-fg-muted">{FRAME.cityInitFailedBody}</p>
        <p className="text-label text-fg-faint">
          {FRAME.cityRestartElapsed(humanDuration(elapsedMs))}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {state.error !== null ? (
            <CopyButton text={state.error} label={FRAME.cityRestartCopyError} />
          ) : null}
          <CopyButton text={FRAME.cityRestartLogPath} label={FRAME.cityRestartCopyLog} />
        </div>
      </Overlay>
    );
  }

  const total = CITY_STARTUP_PHASES.length;
  const step = state.kind === 'restarting' ? state.step : null;

  if (elapsedMs >= CITY_RESTART_SLOW_MS) {
    return (
      <Overlay kind="slow" role="status">
        <Ring fraction={1} tone="warn">
          <span className="text-title font-semibold tabular-nums text-fg">{clock(elapsedSec)}</span>
        </Ring>
        <h2 className="text-title font-semibold text-fg">{FRAME.cityRestartSlowTitle}</h2>
        <p className="text-label text-fg-muted">
          {phaseLabel(state)} · {FRAME.cityRestartSlowSub}
        </p>
        <div className="flex justify-center">
          <CopyButton text={FRAME.cityRestartLogPath} label={FRAME.cityRestartCopyLog} />
        </div>
      </Overlay>
    );
  }

  if (state.kind === 'unreachable') {
    return (
      <Overlay kind="unreachable" role="status">
        <Ring fraction={elapsedMs / CITY_RESTART_USUAL_MS} tone="progress">
          <span className="text-title font-semibold tabular-nums text-fg">{clock(elapsedSec)}</span>
        </Ring>
        <h2 className="text-title font-semibold text-fg">{FRAME.cityRestartUnreachable}</h2>
        <p className="text-label text-fg-muted">{FRAME.cityRestartUnreachableSub}</p>
      </Overlay>
    );
  }

  return (
    <Overlay kind="restarting" role="status">
      <Ring
        fraction={step !== null ? step / total : elapsedMs / CITY_RESTART_USUAL_MS}
        tone="progress"
        label={step !== null ? FRAME.cityRestartStepAria(step, total) : undefined}
      >
        <span className="text-title font-semibold tabular-nums text-fg">
          {step !== null ? FRAME.cityRestartStepRing(step, total) : clock(elapsedSec)}
        </span>
      </Ring>
      <h2 className="text-title font-semibold text-fg">
        {phaseLabel(state)} · <span className="tabular-nums">{clock(elapsedSec)}</span>
      </h2>
      <p className="text-label text-fg-muted">{FRAME.cityRestartPhaseSub}</p>
    </Overlay>
  );
}

function phaseLabel(state: Exclude<DownState, { kind: 'failed' }>): string {
  if (state.kind === 'unreachable') return FRAME.cityRestartUnreachable;
  return (
    (state.phase !== null ? FRAME.cityRestartPhase[state.phase] : undefined) ??
    FRAME.cityRestartPhaseUnknown
  );
}

function Overlay({
  kind,
  role,
  tone = 'normal',
  children,
}: {
  kind: string;
  role: 'status' | 'alert';
  tone?: 'normal' | 'warn';
  children: ReactNode;
}) {
  const overlay = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = overlay.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={overlay}
      aria-label={FRAME.cityRestartLabel}
      onCancel={(event) => event.preventDefault()}
      data-testid="city-restart-overlay"
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center bg-fg/55 p-4 backdrop-blur-[2px] backdrop:bg-transparent"
    >
      <section
        tabIndex={-1}
        role={role}
        aria-live={role === 'alert' ? 'assertive' : 'polite'}
        aria-label={FRAME.cityRestartLabel}
        data-testid="city-restart-banner"
        data-kind={kind}
        className={`max-h-full w-full min-w-0 max-w-sm space-y-3 overflow-y-auto overscroll-contain rounded-md bg-paper px-6 py-6 text-center shadow-xl ${
          tone === 'warn' ? 'border-2 border-warn' : 'border border-rule'
        }`}
      >
        {children}
      </section>
    </dialog>
  );
}

const RING_RADIUS = 30;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function Ring({
  fraction,
  tone,
  label,
  children,
}: {
  fraction: number;
  tone: 'progress' | 'warn';
  label?: string | undefined;
  children: ReactNode;
}) {
  const clamped = Math.min(1, Math.max(0, fraction));
  // 진행·다시 연결 원은 파랑(--changed), 오래 걸림은 주황 — 빨강·초록은 쓰지 않는다.
  const stroke = tone === 'warn' ? 'text-warn' : 'text-changed';
  return (
    <div
      data-testid="city-restart-ring"
      data-fraction={clamped.toFixed(2)}
      aria-label={label}
      className="relative mx-auto h-20 w-20"
    >
      <svg viewBox="0 0 72 72" className="h-20 w-20 -rotate-90" aria-hidden="true">
        <circle
          cx="36"
          cy="36"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="6"
          className="stroke-rule"
        />
        <circle
          cx="36"
          cy="36"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - clamped)}
          className={`${stroke} transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none`}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

function CheckMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7 text-changed" aria-hidden="true">
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), 1_500);
    return () => window.clearTimeout(timer);
  }, [state]);
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  };
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      className="focus-mark rounded-sm border border-rule bg-surface px-3 py-1 text-label font-semibold text-fg hover:bg-surface-tint"
    >
      {state === 'copied'
        ? FRAME.cityRestartCopied
        : state === 'failed'
          ? FRAME.cityRestartCopyFailed
          : label}
    </button>
  );
}
