import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { PageHeader } from '../components/PageHeader';
import { SseIndicator } from '../components/SseIndicator';
import { useVisibleRefresh } from '../hooks/useVisibleRefresh';
import { LIVE_COALESCE_MS, LIVE_FALLBACK_POLL_MS, useRefreshOnChange } from '../hooks/liveRefresh';
import { useOptionalRunSummary } from '../runs/runSummarySubscription';
import { supervisorApi } from '../supervisor/client';
import type {
  WorkflowCard,
  WorkflowRuleStep,
  WorkflowRulesFormula,
} from 'gas-city-dashboard-shared/pc-supervisor';
import {
  actionTone,
  cardPosition,
  cardsAtGate,
  cardsOnStep,
  conditionText,
  layoutSteps,
  parseRuleList,
  rulesForPhase,
  stepRuleLink,
  type FlowNode,
  type RuleList,
  type Tone,
} from '../workflowRules/model';

// Workflow & rules: the installed formula drawn as a flow (steps, order,
// conditions, retry budgets, human gates), the pack's rule table
// (phase × verdict → action), and where every live card is. Everything is
// read from the city — the formula TOML and the rule list its pack exports
// through `[metadata] rules_describe` — so nothing here names a pack.
//
// Colour: blue = automatic, orange = a person decides, purple = condition /
// selection. No red or green (operators who cannot tell them apart).

const REFRESH_MS = 5_000;

const PALETTE: CSSProperties = {
  ['--wr-blue' as string]: '#1f4f9e',
  ['--wr-blue-soft' as string]: '#e6effe',
  ['--wr-orange' as string]: '#a3520a',
  ['--wr-orange-soft' as string]: '#fff3e6',
  ['--wr-purple' as string]: '#7a2e86',
  ['--wr-purple-soft' as string]: '#f6eefa',
};

const TONE_TEXT: Record<Tone, string> = {
  auto: 'text-[color:var(--wr-blue)]',
  human: 'text-[color:var(--wr-orange)]',
  condition: 'text-[color:var(--wr-purple)]',
  muted: 'text-fg-muted',
};

export function WorkflowRulesPage() {
  const city = getActiveCity();
  const [formulas, setFormulas] = useState<WorkflowRulesFormula[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [showCommon, setShowCommon] = useState(false);
  const [focusCard, setFocusCard] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (city === null) return;
    try {
      const res = await supervisorApi().workflowRules(city);
      setFormulas(res.formulas ?? []);
      setError(null);
    } catch (err) {
      setError(formatApiError(err, '워크플로를 불러오지 못했습니다'));
    }
  }, [city]);

  useEffect(() => {
    void load();
  }, [load]);
  // Live: cards move with bead changes. Follow the App-level run-summary
  // subscription (already on bead.*, already coalesced) rather than opening
  // another event stream; while it is open the poll is only a safety net.
  const runSummary = useOptionalRunSummary();
  const sseState = runSummary?.sseState ?? 'closed';
  const live = sseState === 'open';
  useRefreshOnChange(runSummary?.source, () => void load(), LIVE_COALESCE_MS.normal);
  useVisibleRefresh(load, live ? LIVE_FALLBACK_POLL_MS : REFRESH_MS);

  const formula = useMemo(() => {
    if (formulas === null || formulas.length === 0) return null;
    return formulas.find((f) => f.name === picked) ?? formulas[0] ?? null;
  }, [formulas, picked]);
  const rules = useMemo(() => parseRuleList(formula?.rules), [formula]);
  const columns = useMemo(() => layoutSteps(formula?.steps ?? []), [formula]);
  const cards = useMemo(() => formula?.cards ?? [], [formula]);
  const openCards = cards.filter((c) => c.status !== 'closed');
  const highlighted = focusCard === null ? null : (cards.find((c) => c.root === focusCard) ?? null);

  return (
    <div style={PALETTE} className="space-y-10">
      <PageHeader
        title="워크플로·규칙"
        synopsis={
          formula === null
            ? '도시에 설치된 순서표(formula)와 팩이 내보내는 규칙 목록을 그립니다.'
            : `${formula.name} · 진행 중 카드 ${openCards.length}장 · ${
                live ? '바뀌면 바로 반영' : '5초마다 새로 읽음'
              }`
        }
        meta={
          <>
            <SseIndicator state={sseState} />
            {formulas !== null && formulas.length > 1 ? (
              <label className="flex items-center gap-2">
                <span className="text-fg-muted">순서표</span>
                <select
                  aria-label="순서표 고르기"
                  className="bg-transparent border border-rule rounded-sm px-2 py-1 normal-case tracking-normal"
                  value={formula?.name ?? ''}
                  onChange={(e) => setPicked(e.target.value)}
                >
                  {formulas.map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </>
        }
      />

      {error !== null && (
        <p role="alert" className="text-body text-fg-muted">
          {error}
        </p>
      )}
      {formulas === null && error === null && <p className="text-fg-muted italic">불러오는 중.</p>}
      {formulas !== null && formula === null && (
        <p className="text-body text-fg-muted">
          이 도시에는 워크플로 순서표가 없습니다. 팩의 formulas/ 에 순서표를 넣으면 여기에 보입니다.
        </p>
      )}

      {formula !== null && (
        <>
          {formula.description && (
            <p className="text-body text-fg-muted whitespace-pre-line max-w-prose">
              {formula.description}
            </p>
          )}
          <Legend />

          <section aria-labelledby="wr-flow" className="space-y-3">
            <h2 id="wr-flow" className="text-title font-semibold text-fg">
              순서 {highlighted ? `· ${highlighted.title} 위치` : ''}
            </h2>
            <FlowDiagram
              columns={columns}
              rules={rules}
              cards={openCards}
              highlighted={highlighted}
              onPhase={(p) => setPhase(p)}
              activePhase={phase}
            />
            <VarsLine formula={formula} />
          </section>

          <CardsTable
            formula={formula}
            cards={cards}
            focus={focusCard}
            onFocus={(r) => setFocusCard((cur) => (cur === r ? null : r))}
          />

          <RulesSection
            formula={formula}
            rules={rules}
            phase={phase}
            onPhase={setPhase}
            showCommon={showCommon}
            onShowCommon={setShowCommon}
          />
        </>
      )}
    </div>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-6 gap-y-2 text-body text-fg-muted" aria-label="색 설명">
      <li className="flex items-center gap-2">
        <span className="inline-block w-3 h-3 rounded-sm bg-[color:var(--wr-blue)]" /> 자동으로 진행
      </li>
      <li className="flex items-center gap-2">
        <span className="inline-block w-3 h-3 rounded-sm bg-[color:var(--wr-orange)]" /> 사람이
        정함(승인 관문)
      </li>
      <li className="flex items-center gap-2">
        <span className="inline-block w-3 h-3 rounded-sm bg-[color:var(--wr-purple)]" /> 조건·반복
        묶음
      </li>
      <li className="flex items-center gap-2">
        <span className="inline-block w-3 h-3 rounded-full border-2 border-[color:var(--wr-blue)] bg-[color:var(--wr-blue-soft)]" />{' '}
        지금 카드가 있는 곳
      </li>
    </ul>
  );
}

function FlowDiagram({
  columns,
  rules,
  cards,
  highlighted,
  onPhase,
  activePhase,
}: {
  columns: FlowNode[][];
  rules: RuleList | null;
  cards: WorkflowCard[];
  highlighted: WorkflowCard | null;
  onPhase: (phase: string) => void;
  activePhase: string | null;
}) {
  const shown = highlighted ? [highlighted] : cards;
  return (
    <div className="pb-2" data-testid="wr-flow">
      <ol className="flex flex-wrap items-stretch gap-y-4">
        {columns.map((col, i) => (
          <li key={i} className="flex items-center">
            <div className="flex flex-col gap-3 justify-center">
              {col.map((node) => (
                <StepBox
                  key={node.step.id}
                  node={node}
                  rules={rules}
                  cards={shown}
                  onPhase={onPhase}
                  activePhase={activePhase}
                />
              ))}
            </div>
            {i < columns.length - 1 && (
              <span aria-hidden className="px-2 text-fg-faint text-headline select-none">
                →
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function StepBox({
  node,
  rules,
  cards,
  onPhase,
  activePhase,
}: {
  node: FlowNode;
  rules: RuleList | null;
  cards: WorkflowCard[];
  onPhase: (phase: string) => void;
  activePhase: string | null;
}) {
  const { step } = node;
  const isLoop = node.children.length > 0;
  const gateCards = cardsAtGate(cards, step.id);
  return (
    <div className="flex flex-col items-stretch gap-1.5">
      {step.gate && <GateBox gate={step.gate} rules={rules} step={step} cards={gateCards} />}
      <div
        className={`rounded-md border-2 p-3 min-w-[8.5rem] max-w-[22rem] space-y-1.5 ${
          isLoop
            ? 'border-dashed border-[color:var(--wr-purple)] bg-[color:var(--wr-purple-soft)]'
            : step.teardown
              ? 'border-rule bg-surface'
              : 'border-[color:var(--wr-blue)] bg-surface'
        }`}
        data-step={step.id}
      >
        <StepHead step={step} onPhase={onPhase} activePhase={activePhase} />
        {step.condition && (
          <p className="text-label text-[color:var(--wr-purple)]">
            조건: {conditionText(step.condition)}
          </p>
        )}
        {isLoop && (
          <p className="text-label text-[color:var(--wr-purple)] font-semibold">
            반복 최대 {step.max_attempts ?? '?'}회 · 지적이 있으면 원 담당이 고치고 다시
          </p>
        )}
        {step.teardown && <p className="text-label text-fg-muted">결과와 상관없이 마지막에 돎</p>}
        {!isLoop && <CardDots cards={cardsOnStep(cards, step.id)} />}
        {isLoop && (
          <div className="flex items-center gap-1.5 pt-1">
            {node.children.map((col, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <div className="flex flex-col gap-1.5">
                  {col.map((child) => (
                    <div
                      key={child.id}
                      className="rounded border border-[color:var(--wr-blue)] bg-surface px-2 py-1.5 space-y-1"
                      data-step={child.id}
                    >
                      <StepHead step={child} onPhase={onPhase} activePhase={activePhase} small />
                      <CardDots cards={cardsOnStep(cards, child.id)} />
                    </div>
                  ))}
                </div>
                {i < node.children.length - 1 && (
                  <span aria-hidden className="text-fg-faint">
                    →
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StepHead({
  step,
  onPhase,
  activePhase,
  small = false,
}: {
  step: WorkflowRuleStep;
  onPhase: (phase: string) => void;
  activePhase: string | null;
  small?: boolean;
}) {
  const link = stepRuleLink(step);
  return (
    <div className="space-y-0.5">
      <p className={`${small ? 'text-body' : 'text-title'} font-semibold text-fg leading-tight`}>
        {step.title}
      </p>
      {link && (
        <button
          type="button"
          onClick={() => onPhase(link.phase)}
          aria-pressed={activePhase === link.phase}
          className="text-label text-[color:var(--wr-blue)] underline underline-offset-2 hover:opacity-80"
          title="이 단계의 판정 규칙 보기"
        >
          {link.phase}
          {link.verdict ? ` · ${link.verdict}` : ''}
        </button>
      )}
      {step.target && <p className="text-label text-fg-faint">담당 {step.target}</p>}
    </div>
  );
}

function GateBox({
  gate,
  rules,
  step,
  cards,
}: {
  gate: NonNullable<WorkflowRuleStep['gate']>;
  rules: RuleList | null;
  step: WorkflowRuleStep;
  cards: WorkflowCard[];
}) {
  const link = stepRuleLink(step);
  const ruleGate = rules?.gates.find(
    (g) => link && g.phase === link.phase && g.verdict === link.verdict,
  );
  const human = gate.type === 'human';
  return (
    <div
      className={`rounded-md border-2 px-2.5 py-2 max-w-[15rem] space-y-1 ${
        human
          ? 'border-[color:var(--wr-orange)] bg-[color:var(--wr-orange-soft)]'
          : 'border-[color:var(--wr-purple)] bg-[color:var(--wr-purple-soft)]'
      }`}
      data-gate={step.id}
    >
      <p
        className={`text-label font-semibold ${human ? 'text-[color:var(--wr-orange)]' : 'text-[color:var(--wr-purple)]'}`}
      >
        {human ? '사람 관문' : `관문 · ${gate.type}`}
      </p>
      <p className="text-body text-fg leading-tight">
        {ruleGate?.approveText ? `「${ruleGate.approveText}」` : (gate.id ?? '')}
      </p>
      {ruleGate?.ask && <p className="text-label text-fg-muted">{ruleGate.ask}</p>}
      <CardDots cards={cards} tone="human" />
    </div>
  );
}

function CardDots({ cards, tone = 'auto' }: { cards: WorkflowCard[]; tone?: 'auto' | 'human' }) {
  if (cards.length === 0) return null;
  const ring =
    tone === 'human'
      ? 'border-[color:var(--wr-orange)] bg-[color:var(--wr-orange-soft)] text-[color:var(--wr-orange)]'
      : 'border-[color:var(--wr-blue)] bg-[color:var(--wr-blue-soft)] text-[color:var(--wr-blue)]';
  return (
    <ul className="flex flex-wrap gap-1" aria-label="지금 이 단계의 카드">
      {cards.map((c) => (
        <li
          key={c.root}
          className={`rounded-full border-2 px-2 py-0.5 text-label font-semibold ${ring}`}
          title={c.title}
        >
          {c.card ?? c.root}
          {c.attempt && c.attempt > 1 ? ` · ${c.attempt}회차` : ''}
        </li>
      ))}
    </ul>
  );
}

function VarsLine({ formula }: { formula: WorkflowRulesFormula }) {
  const vars = (formula.vars ?? []).filter((v) => v.default !== undefined && v.default !== '');
  if (vars.length === 0) return null;
  return (
    <p className="text-label text-fg-muted">
      기본값: {vars.map((v) => `${v.name}=${v.default}`).join(' · ')}
    </p>
  );
}

function CardsTable({
  formula,
  cards,
  focus,
  onFocus,
}: {
  formula: WorkflowRulesFormula;
  cards: WorkflowCard[];
  focus: string | null;
  onFocus: (root: string) => void;
}) {
  return (
    <section aria-labelledby="wr-cards" className="space-y-3">
      <h2 id="wr-cards" className="text-title font-semibold text-fg">
        카드가 지금 있는 단계
      </h2>
      {cards.length === 0 ? (
        <p className="text-body text-fg-muted">이 순서표로 돈 카드가 아직 없습니다.</p>
      ) : (
        <table className="w-full text-body">
          <thead>
            <tr className="text-left text-label uppercase tracking-wider text-fg-faint border-b border-rule">
              <th className="py-2 pr-4 font-normal">카드</th>
              <th className="py-2 pr-4 font-normal">지금 단계</th>
              <th className="py-2 pr-4 font-normal">회차</th>
              <th className="py-2 pr-4 font-normal">최근 판정</th>
              <th className="py-2 font-normal" />
            </tr>
          </thead>
          <tbody>
            {cards.map((c) => {
              const last = [...(c.steps ?? [])].reverse().find((s) => s.verdict);
              const waiting = c.waiting === 'human';
              return (
                <tr
                  key={c.root}
                  className={`border-b border-rule ${focus === c.root ? 'bg-surface-tint' : ''}`}
                >
                  <td className="py-2 pr-4">
                    <span className="font-semibold text-fg">{c.card ?? c.root}</span>{' '}
                    <span className="text-fg-muted">{c.title}</span>
                  </td>
                  <td
                    className={`py-2 pr-4 ${
                      waiting
                        ? 'text-[color:var(--wr-orange)] font-semibold'
                        : c.status === 'closed'
                          ? 'text-fg-muted'
                          : 'text-[color:var(--wr-blue)] font-semibold'
                    }`}
                  >
                    {cardPosition(formula, c)}
                  </td>
                  <td className="py-2 pr-4 text-fg-muted">
                    {c.attempt ? `${c.attempt}회차` : '-'}
                  </td>
                  <td className="py-2 pr-4 text-fg-muted">{last ? `${last.verdict}` : '-'}</td>
                  <td className="py-2 text-right">
                    {c.status !== 'closed' && (
                      <button
                        type="button"
                        onClick={() => onFocus(c.root)}
                        aria-pressed={focus === c.root}
                        className="text-label text-[color:var(--wr-purple)] underline underline-offset-2"
                      >
                        {focus === c.root ? '전체 보기' : '그림에서 보기'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function RulesSection({
  formula,
  rules,
  phase,
  onPhase,
  showCommon,
  onShowCommon,
}: {
  formula: WorkflowRulesFormula;
  rules: RuleList | null;
  phase: string | null;
  onPhase: (p: string | null) => void;
  showCommon: boolean;
  onShowCommon: (v: boolean) => void;
}) {
  if (rules === null) {
    return (
      <section aria-labelledby="wr-rules" className="space-y-2">
        <h2 id="wr-rules" className="text-title font-semibold text-fg">
          판정 규칙
        </h2>
        <p className="text-body text-fg-muted">
          {formula.rules_error
            ? `팩의 규칙 목록을 읽지 못했습니다: ${formula.rules_error}`
            : '이 순서표의 팩은 규칙 목록을 내보내지 않습니다([metadata] rules_describe 없음).'}
        </p>
      </section>
    );
  }
  const phases = rules.phases;
  const current = phase !== null && phases.includes(phase) ? phase : null;
  const shownPhases = current === null ? phases : [current];
  const actionName = new Map(rules.actions.map((a) => [a.id, a]));
  const usedActions = new Set(rules.rules.map((r) => r.action));
  return (
    <section aria-labelledby="wr-rules" className="space-y-5">
      <div className="space-y-1">
        <h2 id="wr-rules" className="text-title font-semibold text-fg">
          판정 규칙 {rules.title ? `· ${rules.title}` : ''}
        </h2>
        <p className="text-label text-fg-faint">
          {rules.source ? `원본 ${rules.source}` : ''}
          {rules.updatedAt ? ` · 바뀐 시각 ${rules.updatedAt.replace('T', ' ').slice(0, 16)}` : ''}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="단계 고르기">
        <button
          type="button"
          onClick={() => onPhase(null)}
          aria-pressed={current === null}
          className={pillClass(current === null)}
        >
          전체
        </button>
        {phases.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPhase(p)}
            aria-pressed={current === p}
            className={pillClass(current === p)}
          >
            {p} <span className="opacity-70">{rulesForPhase(rules, p, false).length}</span>
          </button>
        ))}
        <label className="ml-2 flex items-center gap-1.5 text-body text-fg-muted">
          <input
            type="checkbox"
            checked={showCommon}
            onChange={(e) => onShowCommon(e.target.checked)}
          />
          모든 단계 공통 판정도 보기
        </label>
      </div>

      <table className="w-full text-body" data-testid="wr-rule-table">
        <thead>
          <tr className="text-left text-label uppercase tracking-wider text-fg-faint border-b border-rule">
            <th className="py-2 pr-4 font-normal w-20">단계</th>
            <th className="py-2 pr-4 font-normal w-32">판정</th>
            <th className="py-2 pr-4 font-normal w-40">행동</th>
            <th className="py-2 font-normal">설명</th>
          </tr>
        </thead>
        <tbody>
          {shownPhases.flatMap((p) =>
            rulesForPhase(rules, p, showCommon).map((r) => {
              const a = actionName.get(r.action);
              const tone = actionTone(rules, r.action);
              return (
                <tr key={`${p}|${r.verdict}`} className="border-b border-rule align-top">
                  <td className="py-1.5 pr-4 font-semibold text-[color:var(--wr-blue)]">{p}</td>
                  <td className="py-1.5 pr-4 font-semibold text-fg">
                    {r.verdict}
                    {r.common && <span className="ml-1 text-label text-fg-faint">공통</span>}
                  </td>
                  <td className={`py-1.5 pr-4 font-semibold ${TONE_TEXT[tone]}`}>
                    {a?.name ?? r.action}
                    {a && (
                      <span className="block text-label font-normal text-fg-muted">
                        {a.goLabel}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-fg-muted">{r.note}</td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>

      <div className="space-y-2">
        <h3 className="text-body font-semibold text-fg">행동 종류 · 반복 한도</h3>
        <table className="w-full text-body">
          <thead>
            <tr className="text-left text-label uppercase tracking-wider text-fg-faint border-b border-rule">
              <th className="py-2 pr-4 font-normal">행동</th>
              <th className="py-2 pr-4 font-normal">다음</th>
              <th className="py-2 pr-4 font-normal">한도</th>
              <th className="py-2 pr-4 font-normal">넘으면</th>
              <th className="py-2 font-normal">사람 확인</th>
            </tr>
          </thead>
          <tbody>
            {rules.actions
              .filter((a) => usedActions.has(a.id) || a.limit !== null || a.human)
              .map((a) => (
                <tr key={a.id} className="border-b border-rule align-top">
                  <td className={`py-1.5 pr-4 font-semibold ${TONE_TEXT[actionTone(rules, a.id)]}`}>
                    {a.name}
                    {a.note && (
                      <span className="block text-label font-normal text-fg-muted max-w-prose">
                        {a.note}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 pr-4 text-fg-muted">{a.goLabel}</td>
                  <td className="py-1.5 pr-4 text-fg">
                    {a.limit === null ? '-' : `카드당 ${a.limit}회`}
                  </td>
                  <td className="py-1.5 pr-4 text-fg-muted">{a.over || '-'}</td>
                  <td
                    className={`py-1.5 ${a.human ? 'text-[color:var(--wr-orange)] font-semibold' : 'text-fg-muted'}`}
                  >
                    {a.human ? '예' : '아니오'}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {rules.gates.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-body font-semibold text-fg">승인 관문</h3>
          <ul className="space-y-1.5">
            {rules.gates.map((g) => (
              <li
                key={`${g.phase}|${g.verdict}`}
                className="border-l-4 border-[color:var(--wr-orange)] bg-[color:var(--wr-orange-soft)] px-3 py-1.5 text-body text-fg"
              >
                <b className="text-[color:var(--wr-orange)]">
                  {g.phase} · {g.verdict}
                </b>{' '}
                승인 문구 「{g.approveText}」 — <span className="text-fg-muted">{g.ask}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {rules.limits.length > 0 && (
        <p className="text-body text-fg-muted">
          전체 한도: {rules.limits.map((l) => `${l.label} ${l.value}`).join(' · ')}
        </p>
      )}

      {rules.pass.length > 0 && (
        <details className="space-y-2">
          <summary className="text-body font-semibold text-fg cursor-pointer">
            통과 조건(있어야 할 근거)
          </summary>
          <table className="w-full text-body mt-2">
            <tbody>
              {rules.pass.map((p) => (
                <tr key={`${p.phase}|${p.change}`} className="border-b border-rule align-top">
                  <td className="py-1.5 pr-4 font-semibold text-[color:var(--wr-blue)] w-20">
                    {p.phase}
                  </td>
                  <td className="py-1.5 pr-4 text-fg w-32">{p.change}</td>
                  <td className="py-1.5 text-fg-muted">{p.needs.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

function pillClass(on: boolean): string {
  return `rounded-full border px-3 py-1 text-body ${
    on
      ? 'border-[color:var(--wr-blue)] bg-[color:var(--wr-blue)] text-white'
      : 'border-rule text-fg hover:border-[color:var(--wr-blue)]'
  }`;
}
