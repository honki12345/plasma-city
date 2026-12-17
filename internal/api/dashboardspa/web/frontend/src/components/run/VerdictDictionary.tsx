import { useEffect, useMemo, useState } from 'react';
import type { WorkflowRulesFormula } from 'gas-city-dashboard-shared/pc-supervisor';
import { formatApiError } from '../../api/client';
import { getActiveCity } from '../../api/cityBase';
import { VERDICT_DICT, ruleText } from '../../lib/ko/runs';
import { supervisorApi } from '../../supervisor/client';
import { verdictDictionary, type DictGroup } from '../../workflowRules/dictionary';
import { parseRuleList, type RuleList, type Tone } from '../../workflowRules/model';

// 판정 사전 inside 「규칙 전체 보기」: the pack rule list (GET /workflow-rules)
// as a reading table, grouped by action group. Read only; every label and
// note comes from the rule list (a person's name in it reads as 「사람」).

const TONE_MARK: Record<Tone, string> = {
  auto: 'border-l-4 border-fg-muted',
  human: 'border-l-4 border-accent',
  condition: 'border-l-4 border-dashed border-fg-muted',
  muted: 'border-l-4 border-rule',
};

interface Book {
  key: string;
  list: RuleList;
}

export function VerdictDictionary() {
  const city = getActiveCity();
  const [formulas, setFormulas] = useState<WorkflowRulesFormula[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (city === null) return;
    let live = true;
    supervisorApi()
      .workflowRules(city)
      .then((res) => {
        if (live) setFormulas(res.formulas ?? []);
      })
      .catch((err: unknown) => {
        if (live) setError(formatApiError(err, VERDICT_DICT.failed));
      });
    return () => {
      live = false;
    };
  }, [city]);

  // One book per rule list; formulas sharing a rule file show it once.
  const books = useMemo<Book[]>(() => {
    const out: Book[] = [];
    for (const f of formulas ?? []) {
      const list = parseRuleList(f.rules);
      if (list === null) continue;
      const key = list.source || f.name;
      if (!out.some((b) => b.key === key)) out.push({ key, list });
    }
    return out;
  }, [formulas]);

  return (
    <section aria-labelledby="verdict-dict-heading" className="w-full space-y-6">
      <div className="space-y-1">
        <h2 id="verdict-dict-heading" className="text-title font-semibold text-fg">
          {VERDICT_DICT.heading}
        </h2>
        <p className="text-body text-fg-muted max-w-prose">{VERDICT_DICT.intro}</p>
      </div>
      {error !== null ? (
        <p role="alert" className="text-body text-warn">
          {error}
        </p>
      ) : formulas === null ? (
        <p className="text-body text-fg-muted italic">{VERDICT_DICT.loading}</p>
      ) : books.length === 0 ? (
        <p className="text-body text-fg-muted">{VERDICT_DICT.empty}</p>
      ) : (
        books.map((b) => <DictBook key={b.key} list={b.list} />)
      )}
    </section>
  );
}

function DictBook({ list }: { list: RuleList }) {
  const groups = useMemo(() => verdictDictionary(list), [list]);
  const total = groups.reduce((n, g) => n + g.actions.reduce((m, a) => m + a.rows.length, 0), 0);
  return (
    <div className="space-y-8">
      <p className="text-label uppercase tracking-wider text-fg-faint tnum">
        {VERDICT_DICT.source(ruleText(list.title), list.updatedAt.replace('T', ' ').slice(0, 16))}
        {' · '}
        {VERDICT_DICT.count(total)}
      </p>
      {groups.map((g) => (
        <DictGroupView key={g.id || '-'} group={g} />
      ))}
    </div>
  );
}

function DictGroupView({ group }: { group: DictGroup }) {
  return (
    <section
      aria-label={ruleText(group.label) || VERDICT_DICT.noGroup}
      data-group={group.id}
      className={`space-y-4 pl-4 ${TONE_MARK[group.tone]}`}
    >
      <h3 className="text-title font-semibold text-fg">
        {ruleText(group.label) || VERDICT_DICT.noGroup}
      </h3>
      {group.actions.map((a) => {
        const name = ruleText(a.action?.name ?? a.id);
        const human = a.action?.human === true;
        return (
          <div key={a.id} data-action={a.id} className="space-y-2">
            <p className="text-body text-fg">
              <span className="font-semibold">{name}</span>
              {a.action?.note ? (
                <span className="text-fg-muted"> — {ruleText(a.action.note)}</span>
              ) : null}
            </p>
            <div className="w-full overflow-x-auto">
              <table className="w-full border-collapse text-left text-body">
                <thead>
                  <tr className="border-b border-rule text-label uppercase tracking-wider text-fg-faint">
                    <th scope="col" className="py-1.5 pr-4 font-normal whitespace-nowrap w-[10rem]">
                      {VERDICT_DICT.colVerdict}
                    </th>
                    <th scope="col" className="py-1.5 pr-4 font-normal whitespace-nowrap w-[6rem]">
                      {VERDICT_DICT.colPhase}
                    </th>
                    <th scope="col" className="py-1.5 pr-4 font-normal">
                      {VERDICT_DICT.colNote}
                    </th>
                    <th scope="col" className="py-1.5 pr-4 font-normal whitespace-nowrap w-[12rem]">
                      {VERDICT_DICT.colGoes}
                    </th>
                    <th scope="col" className="py-1.5 font-normal whitespace-nowrap w-[6rem]">
                      {VERDICT_DICT.colHuman}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {a.rows.map((r) => (
                    <tr
                      key={`${r.phase}:${r.verdict}`}
                      data-verdict={r.verdict}
                      className="border-b border-rule/60 align-top"
                    >
                      <th scope="row" className="py-1.5 pr-4 font-medium whitespace-nowrap">
                        {r.verdict}
                      </th>
                      <td className="py-1.5 pr-4 whitespace-nowrap text-fg-muted">
                        {r.phase || VERDICT_DICT.common}
                      </td>
                      <td className="py-1.5 pr-4 text-fg-muted">{ruleText(r.note)}</td>
                      <td className="py-1.5 pr-4">{name}</td>
                      <td
                        className={`py-1.5 whitespace-nowrap ${human ? 'text-accent' : 'text-fg-faint'}`}
                      >
                        {human ? VERDICT_DICT.yes : VERDICT_DICT.no}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}
