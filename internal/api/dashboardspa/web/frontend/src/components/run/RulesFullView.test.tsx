import { act, cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../../api/cityBase';
import { RUNS_VIEW, VERDICT_DICT } from '../../lib/ko/runs';
import { PACK_TAB_SANDBOX } from '../../routes/PackTab';
import { FORMULA } from '../../workflowRules/runPath.fixture';
import { RulesFullView } from './RulesFullView';

let tabs = [
  { id: 'routing-rules', label: '업무 진행 규칙', formula: 'inbox-card', script: '/x.sh' },
];

vi.mock('../../supervisor/client', () => ({
  supervisorApi: () => ({
    packTabs: vi.fn(async () => ({ tabs })),
    packTabDocumentUrl: (city: string, id: string) => `/v0/city/${city}/pack-tabs/${id}/document`,
    workflowRules: vi.fn(async () => ({ formulas: [FORMULA, { ...FORMULA, name: 'same-rules' }] })),
  }),
}));

vi.mock('../../routes/WorkflowRules', () => ({
  WorkflowRulesPage: () => <p>기본 규칙 화면</p>,
}));

function show(path = '/runs?view=rules') {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      <RulesFullView />
    </MemoryRouter>,
  );
}

describe('RulesFullView', () => {
  beforeEach(() => {
    setActiveCity('rules-city');
    tabs = [
      { id: 'routing-rules', label: '업무 진행 규칙', formula: 'inbox-card', script: '/x.sh' },
    ];
  });
  afterEach(() => cleanup());

  it('shows the pack’s rule screen in the same sandboxed frame the pack tab used', async () => {
    show();
    const frame = (await screen.findByTitle('업무 진행 규칙')) as HTMLIFrameElement;
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('src')).toBe('/v0/city/rules-city/pack-tabs/routing-rules/document');
    expect(frame.getAttribute('sandbox')).toBe(PACK_TAB_SANDBOX);
    expect(frame.className).toContain('w-full');
  });

  it('falls back to the built-in rules view when no pack screen is declared', async () => {
    tabs = [];
    show();
    expect(await screen.findByText('기본 규칙 화면')).toBeTruthy();
  });

  it('switches to 판정 사전: verdicts grouped by action group, read from the rule list', async () => {
    show();
    const parts = screen.getByRole('group', { name: RUNS_VIEW.partAria });
    act(() => within(parts).getByRole('button', { name: RUNS_VIEW.partDict }).click());
    expect(await screen.findByRole('heading', { name: VERDICT_DICT.heading })).toBeTruthy();
    // Formulas sharing one rule list show it once.
    expect(screen.getAllByText(/인박스 라우팅 규칙표/)).toHaveLength(1);

    const human = document.querySelector('section[data-group="훈기님 판단"]') as HTMLElement;
    // The group label is the rule list's own, with a person's name read as 「사람」.
    expect(within(human).getByRole('heading').textContent).toBe('사람 판단');
    const row = human.querySelector('tr[data-verdict="입력부족"]')!;
    const cells = [...row.children].map((c) => c.textContent);
    expect(cells).toEqual([
      '입력부족',
      '접수',
      '사람에게 물을 내용을 정리',
      '사람 확인',
      VERDICT_DICT.no,
    ]);
    expect(document.body.textContent).not.toContain('훈기');
    // No frame on this part.
    expect(screen.queryByTitle('업무 진행 규칙')).toBeNull();
  });

  it('opens straight on 판정 사전 from ?part=dict', async () => {
    show('/runs?view=rules&part=dict');
    expect(await screen.findByRole('heading', { name: VERDICT_DICT.heading })).toBeTruthy();
  });
});
