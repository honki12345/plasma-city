import { lazy, Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatApiError } from '../../api/client';
import { getActiveCity } from '../../api/cityBase';
import { RUNS_VIEW } from '../../lib/ko/runs';
import { PACK_TAB_SANDBOX } from '../../routes/PackTab';
import { supervisorApi } from '../../supervisor/client';
import { LivePackFrame } from '../LivePackFrame';
import { VerdictDictionary } from './VerdictDictionary';

// 「규칙 전체 보기」 inside the 진행 tab (/runs?view=rules). The whole rule
// screen used to be its own header tab (a pack tab, formula [metadata]
// dashboard_tab); it now lives here, under the runs it governs. The pack's
// document is shown exactly as before — same sandboxed frame as the pack tab
// page (scripts yes, same-origin never). A city whose formulas declare no
// pack screen gets the built-in workflow & rules view instead.
// Beside it, 판정 사전 (?part=dict): every verdict of the rule list grouped
// by where it goes — read from GET /workflow-rules, view only.

const PART_PARAM = 'part';
const DICT_PART = 'dict';

const WorkflowRulesPage = lazy(() =>
  import('../../routes/WorkflowRules').then((m) => ({ default: m.WorkflowRulesPage })),
);

interface Tab {
  id: string;
  label: string;
}

export function RulesFullView() {
  const [search, setSearch] = useSearchParams();
  const dict = search.get(PART_PARAM) === DICT_PART;
  const setPart = (toDict: boolean) =>
    setSearch((prev) => {
      const next = new URLSearchParams(prev);
      if (toDict) next.set(PART_PARAM, DICT_PART);
      else next.delete(PART_PARAM);
      return next;
    });
  return (
    <div className="w-full space-y-6">
      <div role="group" aria-label={RUNS_VIEW.partAria} className="flex flex-wrap gap-2">
        {[false, true].map((d) => (
          <button
            key={String(d)}
            type="button"
            aria-pressed={d === dict}
            onClick={() => setPart(d)}
            className={`focus-mark border rounded-sm px-3 py-1 text-body ${
              d === dict
                ? 'border-fg text-fg font-semibold'
                : 'border-rule text-fg-muted hover:text-fg'
            }`}
          >
            {d ? RUNS_VIEW.partDict : RUNS_VIEW.partBoard}
          </button>
        ))}
      </div>
      {dict ? <VerdictDictionary /> : <RulesBoard />}
    </div>
  );
}

function RulesBoard() {
  const city = getActiveCity();
  const [tabs, setTabs] = useState<Tab[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (city === null) return;
    let live = true;
    supervisorApi()
      .packTabs(city)
      .then((res) => {
        if (live) setTabs((res.tabs ?? []).map((t) => ({ id: t.id, label: t.label || t.id })));
      })
      .catch((err: unknown) => {
        if (live) setError(formatApiError(err, RUNS_VIEW.rulesListFailed));
      });
    return () => {
      live = false;
    };
  }, [city]);

  const tab = tabs === null ? null : (tabs.find((t) => t.id === picked) ?? tabs[0] ?? null);
  useEffect(() => {
    setLoading(true);
  }, [tab?.id]);

  if (error !== null) {
    return (
      <p role="alert" className="text-body text-warn">
        {error}
      </p>
    );
  }
  if (tabs === null || city === null) {
    return <p className="text-body text-fg-muted italic">{RUNS_VIEW.rulesLoading}</p>;
  }
  if (tab === null) {
    return (
      <Suspense
        fallback={<p className="text-body text-fg-muted italic">{RUNS_VIEW.rulesLoading}</p>}
      >
        <WorkflowRulesPage />
      </Suspense>
    );
  }
  return (
    <div className="w-full space-y-3" data-rules-full-view="">
      {tabs.length > 1 && (
        <div role="group" aria-label={RUNS_VIEW.rulesPick} className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === tab.id}
              onClick={() => setPicked(t.id)}
              className={`focus-mark border border-rule rounded-sm px-3 py-1 text-label ${
                t.id === tab.id ? 'text-fg font-semibold' : 'text-fg-muted hover:text-fg'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {loading && (
        <p className="text-label text-fg-muted" role="status">
          {RUNS_VIEW.rulesLoading}
        </p>
      )}
      <LivePackFrame
        frameKey={tab.id}
        title={tab.label}
        src={supervisorApi().packTabDocumentUrl(city, tab.id)}
        sandbox={PACK_TAB_SANDBOX}
        onLoad={() => setLoading(false)}
        className="w-full border border-rule bg-white h-[max(40rem,calc(100vh-16rem))]"
      />
    </div>
  );
}
