import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../../api/cityBase';
import { invalidate } from '../../api/cache';
import { buildBeadGraph } from '../../lib/beadGraph';
import { groupBeads } from '../../lib/beadGroups';
import { BEADS } from '../../lib/ko/beads';
import type { SupervisorBead } from '../../supervisor/beadReads';
import { BeadGroupList } from './BeadGroupList';

const LONG_TITLE =
  '기획(대상·시안·정책·범위) — 아주 긴 제목이라도 줄임표 없이 끝까지 다 보여야 하는 단계 카드 제목';

function bead(
  id: string,
  extra: Partial<SupervisorBead> & { deps?: Array<[string, string]> } = {},
): SupervisorBead {
  const { deps, ...rest } = extra;
  return {
    id,
    title: `bead ${id}`,
    status: 'open',
    issue_type: 'task',
    created_at: '2026-12-01T00:00:00Z',
    ...(deps
      ? { dependencies: deps.map(([type, on]) => ({ issue_id: id, depends_on_id: on, type })) }
      : {}),
    ...rest,
  };
}

const step = (id: string, deps: Array<[string, string]>, extra: Partial<SupervisorBead> = {}) =>
  bead(id, { deps: [['tracks', 'wf'], ...deps], metadata: { 'pc.root_bead_id': 'wf' }, ...extra });

// The open-only board list: the closed intake/plan steps are not in it.
const listed: SupervisorBead[] = [
  bead('wf', {
    title: 'inbox-card',
    status: 'in_progress',
    metadata: { 'pc.kind': 'workflow' },
  }),
  step('impl', [['blocks', 'plan']], { status: 'in_progress', title: '구현·PR 등록' }),
  step('verify', [['blocks', 'impl']]),
  bead('req', {
    title: '카드 탭에 비즈 그래프를 보이게',
    status: 'in_progress',
    metadata: { 'inbox.workflow': 'wf' },
  }),
  bead('lonely', { title: 'lonely bead' }),
];

// The whole workflow the expanded row reads (closed steps included).
const whole: SupervisorBead[] = [
  step('intake', [], { status: 'closed' }),
  step('plan', [['blocks', 'intake']], { status: 'closed', title: LONG_TITLE }),
  step('impl', [['blocks', 'plan']], { status: 'in_progress', title: '구현·PR 등록' }),
  step('verify', [['blocks', 'impl']]),
];

const groupReads: URLSearchParams[] = [];

beforeEach(() => {
  setActiveCity('test-city');
  groupReads.length = 0;
  invalidate('beads:group:');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const raw =
        input instanceof Request ? input.url : input instanceof URL ? input.toString() : input;
      const url = new URL(String(raw), window.location.origin);
      if (url.pathname === '/v0/city/test-city/beads') {
        groupReads.push(url.searchParams);
        return json({ items: whole, total: whole.length });
      }
      if (url.pathname === '/v0/city/test-city/bead/wf') {
        return json(listed[0]);
      }
      throw new Error(`unexpected fetch: ${url.pathname}${url.search}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function json(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function renderList(onSelect = vi.fn(), selectedId: string | null = null) {
  const { groups, loose } = groupBeads(listed);
  render(
    <BeadGroupList
      groups={groups}
      loose={loose}
      graph={buildBeadGraph(listed)}
      selectedId={selectedId}
      refreshToken={1}
      onSelect={onSelect}
    />,
  );
  return onSelect;
}

describe('BeadGroupList', () => {
  it('lists one folded row per group with request title, count and in-progress bead', () => {
    renderList();
    const row = screen.getByRole('button', { expanded: false, name: /카드 탭에 비즈 그래프를/ });
    expect(within(row).getByText('req')).toBeTruthy();
    expect(within(row).getByText(BEADS.groupCount(3))).toBeTruthy();
    // The in-progress step is named, not the workflow root.
    expect(within(row).getByText('impl')).toBeTruthy();
    expect(within(row).queryByText('wf')).toBeNull();
    // Nothing drawn until the row is opened.
    expect(screen.queryByRole('group')).toBeNull();
    // The dependency-free bead sits in the folded 「따로 있는 비즈」 row.
    expect(screen.getByRole('button', { name: new RegExp(BEADS.looseTitle) })).toBeTruthy();
    expect(screen.queryByText('lonely bead')).toBeNull();
  });

  it('opening a row draws the whole workflow, closed steps included, with full titles', async () => {
    renderList();
    fireEvent.click(screen.getByRole('button', { name: /카드 탭에 비즈 그래프를/ }));

    const graph = await screen.findByRole('group', {
      name: BEADS.graphAria('req 카드 탭에 비즈 그래프를 보이게'),
    });
    // One read of the whole workflow by its root metadata, closed included.
    await waitFor(() => expect(groupReads).toHaveLength(1));
    expect(groupReads[0]?.get('metadata')).toBe('pc.root_bead_id=wf');
    expect(groupReads[0]?.get('all')).toBe('true');

    // Closed steps (not in the open-only list) are drawn as boxes.
    const plan = await within(graph).findByTitle(BEADS.selectTitle('plan'));
    expect(plan.closest('li')?.getAttribute('data-bead-status')).toBe('closed');
    expect(within(graph).getByTitle(BEADS.selectTitle('intake'))).toBeTruthy();
    // Full title, no clamp / ellipsis.
    const title = within(plan).getByText(LONG_TITLE);
    expect(title.className).not.toMatch(/line-clamp|truncate/);
    // Every bead keeps its own box (root too), the request card is the row title.
    for (const id of ['wf', 'intake', 'plan', 'impl', 'verify']) {
      expect(within(graph).getByTitle(BEADS.selectTitle(id))).toBeTruthy();
    }
    expect(within(graph).queryByTitle(BEADS.selectTitle('req'))).toBeNull();
    // Status is carried by shape: in progress is the filled box.
    const impl = within(graph).getByTitle(BEADS.selectTitle('impl'));
    expect(impl.className).toContain('bg-fg');
  });

  it('hover shows the info card with linked beads; click selects the bead', async () => {
    const onSelect = renderList();
    fireEvent.click(screen.getByRole('button', { name: /카드 탭에 비즈 그래프를/ }));
    const graph = await screen.findByRole('group');
    const impl = await within(graph).findByTitle(BEADS.selectTitle('impl'));

    fireEvent.mouseEnter(impl);
    const tip = await screen.findByRole('tooltip');
    expect(within(tip).getByText(BEADS.graphHoverUp)).toBeTruthy();
    expect(within(tip).getByText(/막음\(blocks\) · plan/)).toBeTruthy();
    expect(within(tip).getByText(/막음\(blocks\) · verify/)).toBeTruthy();

    fireEvent.click(impl);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'impl' }));
  });

  it('several rows can be open at once and a selected bead unfolds its row', async () => {
    renderList(vi.fn(), 'lonely');
    // Deep-linked loose bead: its row is open.
    const lonely = await screen.findByText('lonely bead');
    // The 「따로 있는 비즈」 row shows the whole title too — no clamp / ellipsis.
    expect(lonely.className).not.toMatch(/line-clamp|truncate/);
    expect(lonely.className).toContain('break-words');
    fireEvent.click(screen.getByRole('button', { name: /카드 탭에 비즈 그래프를/ }));
    expect(await screen.findByRole('group')).toBeTruthy();
    expect(screen.getByText('lonely bead')).toBeTruthy();
  });

  it('a 내 차례 row says why it waits and opens the decision without unfolding (ca-y1mxzx)', () => {
    const { groups, loose } = groupBeads(listed);
    const onOpenBead = vi.fn();
    render(
      <BeadGroupList
        groups={groups}
        loose={loose}
        graph={buildBeadGraph(listed)}
        selectedId={null}
        refreshToken={1}
        onSelect={vi.fn()}
        onOpenBead={onOpenBead}
        mineOf={(key) =>
          key === 'wf'
            ? {
                line: '결정 기다림 3시간째 · 기획(대상·시안·정책·범위)',
                beadId: 'plan',
                decision: true,
                severity: 'attention',
              }
            : null
        }
        orphans={[
          {
            id: 'beads:far:stalled',
            title: 'far 멈춤',
            mine: {
              line: '3시간째 멈춤 · 담당 없음',
              beadId: 'far',
              decision: false,
              severity: 'attention',
            },
          },
        ]}
      />,
    );

    const row = screen
      .getByRole('button', { name: /카드 탭에 비즈 그래프를/ })
      .closest('li') as HTMLElement;
    expect(row.getAttribute('data-attention-severity')).toBe('attention');
    expect(within(row).getByText(BEADS.needsYou)).toBeTruthy();
    expect(within(row).getByText('결정 기다림 3시간째 · 기획(대상·시안·정책·범위)')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: BEADS.openDecision }));
    expect(onOpenBead).toHaveBeenCalledWith('plan');
    // The button opens the card; it does not fold the row open.
    expect(
      screen.getByRole('button', { name: /카드 탭에 비즈 그래프를/ }).getAttribute('aria-expanded'),
    ).toBe('false');

    // A 내 차례 whose card is on no row still shows, first, with its own button.
    const items = within(screen.getByRole('list', { name: BEADS.groupsAria })).getAllByRole(
      'listitem',
    );
    expect(items[0]?.textContent).toContain('far 멈춤');
    fireEvent.click(within(items[0] as HTMLElement).getByRole('button', { name: BEADS.open }));
    expect(onOpenBead).toHaveBeenCalledWith('far');
  });

  it('a request with two runs draws one graph per run, one above the other', async () => {
    const twoRuns = [
      bead('req', {
        title: '이어 붙인 요청',
        status: 'in_progress',
        metadata: { 'inbox.workflow': 'wf' },
      }),
      bead('req.2', { deps: [['parent-child', 'req']] }),
      bead('wf2', {
        title: 'inbox-card',
        status: 'in_progress',
        metadata: { 'pc.kind': 'workflow', 'pc.input_convoy_id': 'cv' },
      }),
    ];
    const { groups, loose } = groupBeads(twoRuns, [
      bead('cv', { issue_type: 'convoy', deps: [['tracks', 'req.2']] }),
    ]);
    expect(groups).toHaveLength(1);
    render(
      <BeadGroupList
        groups={groups}
        loose={loose}
        graph={buildBeadGraph(twoRuns)}
        selectedId={null}
        refreshToken={1}
        onSelect={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /이어 붙인 요청/ }));
    expect(await screen.findByText(BEADS.groupRunCaption(1, 'wf'))).toBeTruthy();
    expect(screen.getByText(BEADS.groupRunCaption(2, 'wf2'))).toBeTruthy();
    const graphs = await screen.findAllByRole('group');
    expect(graphs).toHaveLength(2);
    // Each run reads its own whole workflow.
    await waitFor(() =>
      expect(groupReads.map((q) => q.get('metadata')).sort()).toEqual([
        'pc.root_bead_id=wf',
        'pc.root_bead_id=wf2',
      ]),
    );
  });
});
