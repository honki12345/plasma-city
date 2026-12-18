import { getActiveCity } from '../api/cityBase';
import { useNow } from '../contexts/NowContext';
import {
  CITY_STARTUP_PHASES,
  useCityRestart,
  type CityRestartState,
  type UseCityRestartOptions,
} from '../hooks/useCityRestart';
import { FRAME } from '../lib/ko/frame';

// ca-v9c8g — 관리자(supervisor)가 다시 뜨는 약 3분 동안 화면 맨 위에 띄우는 안내.
// 「끊김 · city not found」 대신 이유와 지금 단계·지난 시간을 보여 주고,
// 도시가 다시 뜨면 useCityRestart 가 화면을 저절로 다시 불러온다.

/** 이 시간을 넘기면 관리자 기록을 보라는 한 줄을 덧붙인다. */
export const CITY_RESTART_SLOW_MS = 6 * 60_000;

export function CityRestartBanner(options: UseCityRestartOptions = {}) {
  const state = useCityRestart(getActiveCity(), options);
  if (state.kind === 'up') return null;
  return <CityRestartNotice state={state} />;
}

export function CityRestartNotice({ state }: { state: Exclude<CityRestartState, { kind: 'up' }> }) {
  const now = useNow();
  const elapsedMs = Math.max(0, now - state.since);
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const elapsed = FRAME.minutesSeconds(Math.floor(elapsedSec / 60), elapsedSec % 60);

  let phase: string;
  if (state.kind === 'unreachable') {
    phase = FRAME.cityRestartUnreachable;
  } else {
    const label =
      (state.phase !== null ? FRAME.cityRestartPhase[state.phase] : undefined) ??
      FRAME.cityRestartPhaseUnknown;
    phase =
      state.step !== null
        ? `${label}${FRAME.cityRestartStep(state.step, CITY_STARTUP_PHASES.length)}`
        : label;
  }

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="city-restart-banner"
      className="mb-8 border border-warn/60 bg-warn/10 rounded-sm px-4 py-3 space-y-1"
    >
      <p className="text-body font-semibold text-fg">{FRAME.cityRestartTitle}</p>
      <p className="text-body text-fg-muted">{FRAME.cityRestartBody}</p>
      <p className="text-label text-fg-muted">
        {FRAME.cityRestartNow} {phase} · {FRAME.cityRestartElapsed(elapsed)}
      </p>
      {elapsedMs >= CITY_RESTART_SLOW_MS ? (
        <p className="text-label text-warn">{FRAME.cityRestartSlow}</p>
      ) : null}
    </section>
  );
}
