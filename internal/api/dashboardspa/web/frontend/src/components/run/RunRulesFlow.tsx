import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { WorkflowRulesFormula } from 'gas-city-dashboard-shared/pc-supervisor';
import { formatApiError } from '../../api/client';
import { getActiveCity } from '../../api/cityBase';
import { useVisibleRefresh } from '../../hooks/useVisibleRefresh';
import {
  LIVE_COALESCE_MS,
  LIVE_FALLBACK_POLL_MS,
  useRefreshOnChange,
} from '../../hooks/liveRefresh';
import { useOptionalRunSummary } from '../../runs/runSummarySubscription';
import { RUN_RULES, ruleText } from '../../lib/ko/runs';
import { supervisorApi } from '../../supervisor/client';
import { parseRuleList } from '../../workflowRules/model';
import {
  runRulePath,
  type GoReading,
  type PhasePathItem,
  type PhaseStatus,
} from '../../workflowRules/runPath';

// 「규칙표 흐름」 on a run's detail page: where this run sits in its pack's
// phase order and, for every phase it has passed or is on, which verdict it
// got, the rule-table line for that verdict and where that sent it. Reuses
// GET /workflow-rules (the formula steps, the card positions and the pack's
// rule list) — read only, no actions. A formula without a rule list draws
// nothing.

const REFRESH_MS = 10_000;

export const RUNS_RULES_HREF = '/runs?view=rules';

const BOX: Record<PhaseStatus, string> = {
  current: 'border-2 border-fg bg-surface-tint text-fg',
  done: 'border border-rule text-fg',
  failed: 'border border-warn text-warn',
  skipped: 'border border-dashed border-rule text-fg-faint',
  pending: 'border border-rule/60 text-fg-faint',
};

const MARK: Record<PhaseStatus, string> = {
  current: '●',
  done: '✓',
  failed: '!',
  skipped: '–',
  pending: '·',
};

export function RunRulesFlow({
  rootBeadId,
  formulaName,
}: {
  rootBeadId: string;
  formulaName?: string | undefined;
}) {
  const city = getActiveCity();
  const [formula, setFormula] = useState<WorkflowRulesFormula | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (city === null) return;
    try {
      const res = await supervisorApi().workflowRules(city, formulaName);
      const all = res.formulas ?? [];
      const withCard = all.find((f) => (f.cards ?? []).some((c) => c.root === rootBeadId));
      setFormula(withCard ?? all.find((f) => f.name === formulaName) ?? null);
      setError(null);
    } catch (err) {
      setError(formatApiError(err, RUN_RULES.failed));
    }
  }, [city, formulaName, rootBeadId]);

  useEffect(() => {
    void load();
  }, [load]);
  // Live: this run's card moves with bead changes, which the App-level
  // run-summary subscription already follows (no extra stream on a page that
  // already holds the run-detail stream); the poll is then only a safety net.
  const runSummary = useOptionalRunSummary();
  useRefreshOnChange(runSummary?.source, () => void load(), LIVE_COALESCE_MS.normal);
  useVisibleRefresh(load, runSummary?.sseState === 'open' ? LIVE_FALLBACK_POLL_MS : REFRESH_MS);

  const rules = useMemo(() => parseRuleList(formula?.rules), [formula]);
  const card = useMemo(
    () => (formula?.cards ?? []).find((c) => c.root === rootBeadId) ?? null,
    [formula, rootBeadId],
  );
  const path = useMemo(
    () => (rules && card ? runRulePath(formula?.steps ?? [], rules, card) : []),
    [formula, rules, card],
  );

  // Nothing to say for a formula without a pack rule list.
  if (formula !== undefined && rules === null && error === null) return null;

  return (
    <section aria-labelledby="run-rules-heading" className="mt-10 w-full space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 space-y-1">
          <h2 id="run-rules-heading" className="text-title font-semibold text-fg">
            {RUN_RULES.heading}
          </h2>
          <p className="text-body text-fg-muted max-w-prose">{RUN_RULES.intro}</p>
        </div>
        <Link
          to={RUNS_RULES_HREF}
          className="focus-mark text-label uppercase tracking-wider text-fg-muted hover:text-fg underline-offset-4 hover:underline"
        >
          {RUN_RULES.seeAll}
        </Link>
      </div>

      {error !== null ? (
        // A secondary panel: its read failure is told in place, not raised as
        // a page alert (the run detail above owns the page's error state).
        <p className="text-body text-warn">{error}</p>
      ) : formula === undefined ? (
        <p className="text-body text-fg-muted italic">{RUN_RULES.loading}</p>
      ) : card === null ? (
        <p className="text-body text-fg-muted">{RUN_RULES.noCard}</p>
      ) : (
        <>
          <PhaseFlow path={path} />
          <PhaseTable path={path} />
        </>
      )}
    </section>
  );
}

function PhaseFlow({ path }: { path: PhasePathItem[] }) {
  return (
    <ol
      aria-label={RUN_RULES.flowAria}
      className="grid w-full gap-2 [grid-template-columns:repeat(auto-fit,minmax(9rem,1fr))]"
    >
      {path.map((p, i) => (
        <li
          key={p.phase}
          data-phase={p.phase}
          data-status={p.status}
          aria-current={p.status === 'current' ? 'step' : undefined}
          className={`relative flex min-w-0 flex-col gap-1 rounded-sm px-3 py-2 ${BOX[p.status]}`}
        >
          <span className="flex items-baseline gap-2 text-label tnum">
            <span aria-hidden="true">{i === 0 ? '' : '→'}</span>
            <span className="text-fg-faint">{i + 1}</span>
            <span className={p.status === 'current' ? 'font-semibold' : ''}>
              <span aria-hidden="true">{MARK[p.status]} </span>
              {RUN_RULES.status[p.status]}
              {p.attempt !== null && p.attempt > 1 ? ` · ${RUN_RULES.attempt(p.attempt)}` : ''}
            </span>
          </span>
          <span
            className={`text-body truncate ${p.status === 'current' ? 'font-semibold' : 'font-medium'}`}
          >
            {p.phase}
          </span>
          <span className="text-label truncate" title={p.verdict || undefined}>
            {p.verdict || (p.status === 'current' ? RUN_RULES.waitingVerdict : '\u00a0')}
          </span>
        </li>
      ))}
    </ol>
  );
}

function goText(go: GoReading | null): string {
  if (go === null) return '—';
  switch (go.kind) {
    case 'jump':
      return RUN_RULES.goJump(go.phase);
    case 'ask':
      return RUN_RULES.goAsk;
    case 'end':
      return RUN_RULES.goEnd;
    case 'label':
      return ruleText(go.text);
  }
}

function PhaseTable({ path }: { path: PhasePathItem[] }) {
  const rows = path.filter((p) => p.status !== 'pending');
  if (rows.length === 0) return null;
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full border-collapse text-left text-body">
        <thead>
          <tr className="border-b border-rule text-label uppercase tracking-wider text-fg-faint">
            <th scope="col" className="py-2 pr-4 font-normal whitespace-nowrap">
              {RUN_RULES.colPhase}
            </th>
            <th scope="col" className="py-2 pr-4 font-normal whitespace-nowrap">
              {RUN_RULES.colStatus}
            </th>
            <th scope="col" className="py-2 pr-4 font-normal whitespace-nowrap">
              {RUN_RULES.colVerdict}
            </th>
            <th scope="col" className="py-2 pr-4 font-normal w-1/2">
              {RUN_RULES.colRule}
            </th>
            <th scope="col" className="py-2 pr-4 font-normal">
              {RUN_RULES.colGoes}
            </th>
            <th scope="col" className="py-2 font-normal whitespace-nowrap">
              {RUN_RULES.colNext}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr
              key={p.phase}
              data-phase={p.phase}
              className={`border-b border-rule align-top ${
                p.status === 'skipped' ? 'text-fg-faint' : 'text-fg'
              } ${p.status === 'current' ? 'bg-surface-tint' : ''}`}
            >
              <th scope="row" className="py-2 pr-4 font-semibold whitespace-nowrap">
                {p.phase}
              </th>
              <td className="py-2 pr-4 whitespace-nowrap">
                {RUN_RULES.status[p.status]}
                {p.attempt !== null && p.attempt > 1 ? ` · ${RUN_RULES.attempt(p.attempt)}` : ''}
              </td>
              <td className="py-2 pr-4 whitespace-nowrap">
                {p.verdict ||
                  (p.status === 'current' ? RUN_RULES.waitingVerdict : RUN_RULES.noVerdict)}
              </td>
              <td className="py-2 pr-4">
                {p.rule ? (
                  <>
                    <span className="font-medium">{ruleText(p.action?.name ?? p.rule.action)}</span>
                    {p.rule.note && (
                      <span className="text-fg-muted"> · {ruleText(p.rule.note)}</span>
                    )}
                  </>
                ) : (
                  <span className="text-fg-faint">—</span>
                )}
              </td>
              <td className="py-2 pr-4">{p.verdict ? goText(p.goes) : '—'}</td>
              <td className="py-2 whitespace-nowrap">
                {p.next ? `→ ${p.next}` : p.status === 'current' ? RUN_RULES.stillHere : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
