import { useEffect, useRef, useState } from 'react';
import type { CityInfo } from 'gas-city-dashboard-shared/pc-supervisor';
import { supervisorApi } from '../supervisor/client';

// ca-v9c8g — 관리자(supervisor)가 다시 뜨는 동안의 안내.
//
// 배포(pc-reinstall.sh)는 관리자를 다시 시작한다. 새 관리자가 세션을 다시
// 붙이는 약 3분 동안 도시 화면 읽기가 모두 404(city not found or not running)를
// 내서 대시보드가 고장 난 것처럼 보였다. 그동안 /v0/cities 는 도시를
// running=false 와 지금 단계(status)로 내보낸다. 그것을 읽어 「다시 뜨는 중」
// 안내를 띄우고, 도시가 다시 running 이 되면 화면을 저절로 다시 연결한다.

/** 관리자가 도시를 띄우는 단계(internal/api/supervisor.go allStartupPhases와 같은 순서). */
export const CITY_STARTUP_PHASES = [
  'loading_config',
  'starting_bead_store',
  'resolving_formulas',
  'adopting_sessions',
  'starting_agents',
] as const;

export type CityRestartState =
  | { kind: 'up' }
  /** 관리자는 응답하지만 도시가 아직 running 이 아님. */
  | { kind: 'restarting'; since: number; phase: string | null; step: number | null }
  /** 관리자 자체가 응답하지 않음(다시 시작하는 첫 몇 초). */
  | { kind: 'unreachable'; since: number }
  /**
   * 관리자가 도시를 띄우지 못함(status=init_failed 또는 error 있음 · cmd/pc/city_registry.go).
   * 기다려도 저절로 뜨지 않는 진짜 고장이라 「다시 뜨는 중」과 따로 보인다.
   */
  | { kind: 'failed'; since: number; error: string | null };

/** 관리자가 도시 띄우기에 실패했을 때 내는 status. */
export const CITY_INIT_FAILED_STATUS = 'init_failed';

export type CityPollResult = { ok: true; city: CityInfo | undefined } | { ok: false };

/** 관리자에 연결하지 못한 것이 이만큼 이어져야 「다시 뜨는 중」으로 본다(한 번 놓친 것은 무시). */
export const UNREACHABLE_AFTER_FAILURES = 2;
/** 평소 확인 간격. */
export const UP_POLL_MS = 10_000;
/** 다시 뜨는 동안 확인 간격. */
export const DOWN_POLL_MS = 3_000;

/**
 * 한 번 확인한 결과로 다음 상태를 정한다(순수 함수 — 시험용).
 * `failures`는 이번 결과까지 셈한 연속 실패 횟수.
 */
export function nextCityRestartState(
  prev: CityRestartState,
  result: CityPollResult,
  failures: number,
  now: number,
): CityRestartState {
  if (!result.ok) {
    if (prev.kind !== 'up') return prev;
    return failures >= UNREACHABLE_AFTER_FAILURES ? { kind: 'unreachable', since: now } : prev;
  }
  const city = result.city;
  // 목록에 없는 도시(이름 바뀜 등)는 이 안내가 아니라 도시 고르기 화면 몫이다.
  if (city === undefined || city.running) return { kind: 'up' };
  const error = city.error !== undefined && city.error.trim() !== '' ? city.error.trim() : null;
  if (city.status === CITY_INIT_FAILED_STATUS || error !== null) {
    return {
      kind: 'failed',
      since: prev.kind === 'up' ? now : prev.since,
      error,
    };
  }
  const phase = city.status !== undefined && city.status !== '' ? city.status : null;
  const index = phase === null ? -1 : CITY_STARTUP_PHASES.indexOf(phase as never);
  return {
    kind: 'restarting',
    since: prev.kind === 'up' ? now : prev.since,
    phase,
    step: index >= 0 ? index + 1 : null,
  };
}

export interface UseCityRestartOptions {
  /** 도시가 다시 running 이 되었을 때(기본: 화면을 다시 불러옴). */
  onRecovered?: () => void;
}

function reloadPage(): void {
  window.location.reload();
}

/**
 * 활성 도시가 다시 뜨는 중인지 지켜본다. 처음 한 번은 바로, 그다음은 평소 10초,
 * 다시 뜨는 동안 3초마다 /v0/cities 를 읽는다. 탭이 숨겨져 있으면 읽지 않고,
 * 다시 보이면 바로 읽는다.
 */
export function useCityRestart(
  cityName: string | null,
  options: UseCityRestartOptions = {},
): CityRestartState {
  const [state, setState] = useState<CityRestartState>({ kind: 'up' });
  const stateRef = useRef(state);
  stateRef.current = state;
  const onRecoveredRef = useRef(options.onRecovered ?? reloadPage);
  onRecoveredRef.current = options.onRecovered ?? reloadPage;

  useEffect(() => {
    if (cityName === null) return;
    let cancelled = false;
    let timer: number | undefined;
    let inFlight = false;
    let failures = 0;

    const schedule = () => {
      if (cancelled) return;
      window.clearTimeout(timer);
      const delay = stateRef.current.kind === 'up' ? UP_POLL_MS : DOWN_POLL_MS;
      timer = window.setTimeout(check, delay);
    };

    const apply = (result: CityPollResult) => {
      failures = result.ok ? 0 : failures + 1;
      const prev = stateRef.current;
      const next = nextCityRestartState(prev, result, failures, Date.now());
      if (next !== prev) {
        stateRef.current = next;
        setState(next);
      }
      if (prev.kind !== 'up' && next.kind === 'up') onRecoveredRef.current();
    };

    function check() {
      if (cancelled) return;
      if (document.hidden || inFlight) {
        schedule();
        return;
      }
      inFlight = true;
      let request: Promise<CityPollResult>;
      try {
        request = supervisorApi()
          .listCities()
          .then(
            (list): CityPollResult => ({
              ok: true,
              city: (list.items ?? []).find((c) => c.name === cityName),
            }),
            (): CityPollResult => ({ ok: false }),
          );
      } catch {
        request = Promise.resolve({ ok: false });
      }
      void request.then((result) => {
        inFlight = false;
        if (cancelled) return;
        apply(result);
        schedule();
      });
    }

    const onVisible = () => {
      if (!document.hidden) check();
    };
    document.addEventListener('visibilitychange', onVisible);
    // 다시 뜨는 중에 대시보드를 연 경우에도 안내가 바로 뜨게 첫 확인은 곧바로 한다.
    check();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [cityName]);

  return state;
}
