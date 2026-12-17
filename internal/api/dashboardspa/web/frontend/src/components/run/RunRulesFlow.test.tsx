import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowRulesFormula } from 'gas-city-dashboard-shared/pc-supervisor';
import { setActiveCity } from '../../api/cityBase';
import { RUN_RULES } from '../../lib/ko/runs';
import { CARD, FORMULA } from '../../workflowRules/runPath.fixture';
import { RunRulesFlow, RUNS_RULES_HREF } from './RunRulesFlow';

let formulas: WorkflowRulesFormula[] = [FORMULA];
const workflowRules = vi.fn(async (_city: string, _formula?: string) => ({ formulas }));

vi.mock('../../supervisor/client', () => ({
  supervisorApi: () => ({
    workflowRules: (city: string, formula?: string) => workflowRules(city, formula),
  }),
}));

function show(root = 'ca-root') {
  return render(
    <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <RunRulesFlow rootBeadId={root} formulaName="inbox-card" />
    </MemoryRouter>,
  );
}

describe('RunRulesFlow', () => {
  beforeEach(() => {
    setActiveCity('rules-city');
    formulas = [FORMULA];
    workflowRules.mockClear();
  });
  afterEach(() => cleanup());

  it('draws the phase order with this run’s place, and the rule line for each passed phase', async () => {
    show();
    const flow = await screen.findByRole('list', { name: RUN_RULES.flowAria });
    expect(workflowRules).toHaveBeenCalledWith('rules-city', 'inbox-card');
    const items = within(flow).getAllByRole('listitem');
    expect(items.map((li) => li.getAttribute('data-phase'))).toEqual([
      '접수',
      '조사',
      '기획',
      '구현',
      '검증',
      '리뷰',
      '반영',
    ]);
    const current = items.find((li) => li.getAttribute('aria-current') === 'step')!;
    expect(current.getAttribute('data-phase')).toBe('리뷰');
    expect(current.textContent).toContain(RUN_RULES.status.current);

    const table = screen.getByRole('table');
    const row = (phase: string) => table.querySelector(`tr[data-phase="${phase}"]`)!;
    expect(row('접수').textContent).toContain('신규');
    expect(row('접수').textContent).toContain('담당 배정 · 중복 확인 후 조사 배정');
    expect(row('접수').textContent).toContain('→ 구현');
    expect(row('조사').textContent).toContain(RUN_RULES.status.skipped);
    expect(row('검증').textContent).toContain(RUN_RULES.attempt(2));
    expect(row('리뷰').textContent).toContain(RUN_RULES.stillHere);
    // A phase not reached yet has no row.
    expect(table.querySelector('tr[data-phase="반영"]')).toBeNull();

    expect(screen.getByRole('link', { name: RUN_RULES.seeAll }).getAttribute('href')).toBe(
      RUNS_RULES_HREF,
    );
  });

  it('never shows a person’s name from the rule text', async () => {
    formulas = [
      {
        ...FORMULA,
        cards: [
          {
            ...CARD,
            current: ['intake'],
            steps: [{ step: 'intake-work', bead: 'a', status: 'open', verdict: '입력부족' }],
          },
        ],
      },
    ];
    show();
    await screen.findByRole('table');
    expect(document.body.textContent).toContain('사람에게 물을 내용을 정리');
    expect(document.body.textContent).toContain(RUN_RULES.goAsk);
    expect(document.body.textContent).not.toContain('훈기');
  });

  it('says so when the run is not a card of a rule-bearing formula', async () => {
    show('ca-other');
    expect(await screen.findByText(RUN_RULES.noCard)).toBeTruthy();
  });

  it('draws nothing for a formula without a rule list', async () => {
    const { rules: _drop, ...noRules } = FORMULA;
    formulas = [noRules];
    const { container } = show();
    await vi.waitFor(() => expect(workflowRules).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe('');
  });
});
