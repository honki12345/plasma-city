import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { WorkflowRulesFormula } from 'gas-city-dashboard-shared/pc-supervisor';
import { getActiveCity } from '../api/cityBase';
import { useVisibleRefresh } from '../hooks/useVisibleRefresh';
import { LIVE_COALESCE_MS, LIVE_FALLBACK_POLL_MS, useRefreshOnChange } from '../hooks/liveRefresh';
import { useOptionalRunSummary } from '../runs/runSummarySubscription';
import { supervisorApi } from '../supervisor/client';
import { parseRuleList } from './model';
import { runRulePath, type PhasePathItem } from './runPath';

const REFRESH_MS = 15_000;

/**
 * Every run card's path through its pack's phases, keyed by the run's root
 * bead id. One GET /workflow-rules for the whole run list (not one per card),
 * re-read when the run summary moves. Runs whose formula has no pack rule list
 * are simply absent from the map.
 */
export function useRunRulePaths(): ReadonlyMap<string, PhasePathItem[]> {
  const city = getActiveCity();
  const [formulas, setFormulas] = useState<WorkflowRulesFormula[]>([]);

  const load = useCallback(async () => {
    if (city === null) return;
    try {
      const res = await supervisorApi().workflowRules(city);
      setFormulas(res.formulas ?? []);
    } catch {
      // The mini graph is a nicety; the run list still shows without it.
    }
  }, [city]);

  useEffect(() => {
    void load();
  }, [load]);
  const runSummary = useOptionalRunSummary();
  useRefreshOnChange(runSummary?.source, () => void load(), LIVE_COALESCE_MS.normal);
  useVisibleRefresh(load, runSummary?.sseState === 'open' ? LIVE_FALLBACK_POLL_MS : REFRESH_MS);

  return useMemo(() => {
    const out = new Map<string, PhasePathItem[]>();
    for (const f of formulas) {
      const rules = parseRuleList(f.rules);
      if (rules === null) continue;
      for (const card of f.cards ?? []) {
        if (!card.root || out.has(card.root)) continue;
        out.set(card.root, runRulePath(f.steps ?? [], rules, card));
      }
    }
    return out;
  }, [formulas]);
}

const EMPTY: ReadonlyMap<string, PhasePathItem[]> = new Map();

/** The run list's paths, provided once by RunMap and read by each LaneCard. */
export const RunRulePathsContext = createContext<ReadonlyMap<string, PhasePathItem[]>>(EMPTY);

export function useRunRulePath(rootBeadId: string): PhasePathItem[] | undefined {
  return useContext(RunRulePathsContext).get(rootBeadId);
}
