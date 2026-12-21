import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../api/cityBase';
import { invalidate, setCached } from '../api/cache';
import { AttentionProvider } from '../attention/context';
import type { AttentionContributor } from '../attention/compose';
import { NowProvider } from '../contexts/NowContext';
import { READ_ONLY_CONTROL_TITLE, ReadOnlyProvider } from '../contexts/ReadOnlyContext';
import { BEADS } from '../lib/ko/beads';
import type { SupervisorBead } from '../supervisor/beadReads';
import { BeadsPage } from './Beads';

// 읽기 전용 표시 글자는 ReadOnlyContext(다른 구역)가 정한다. 한국어로 바뀌기 전후 모두 맞게 둘 다 받는다.
const READ_ONLY_TEXT = /^읽기 전용$/;

interface FetchCall {
  method: string;
  path: string;
  query: URLSearchParams;
}

const fetchCalls: FetchCall[] = [];

beforeEach(() => {
  setActiveCity('test-city');
  fetchCalls.length = 0;
  invalidate('beads:board:');
  invalidate('sessions');
  invalidate('agents');
  invalidate('rigs');
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BeadsPage supervisor reads', () => {
  it('shows only real current work without requesting the slow closed-history supervisor path', async () => {
    renderPage();

    await screen.findByText('direct supervisor bead');

    expect(screen.queryByText('supervisor noise bead')).toBeNull();
    expect(fetchCalls.some((call) => call.path === '/api/city/test-city/beads')).toBe(false);
    // The windowed read plus the dedicated in-progress leg (gp-6xd F1) —
    // neither is the slow closed-history (all=true) path.
    expect(beadFetches()).toHaveLength(2);
    expect(beadFetches().every((call) => call.query.has('all'))).toBe(false);
    expect(beadFetches().every((call) => call.query.has('type'))).toBe(false);
  });

  it('does not seed the board from another city cache entry', async () => {
    setCached('beads:board:', {
      items: [bead({ id: 'legacy-city-bead', title: 'legacy city bead' })],
      total: 1,
      upstream_fetched: 1,
      fetch_limit: 1000,
    });

    renderPage();

    expect(screen.queryByText('legacy city bead')).toBeNull();
    expect(screen.getAllByText(BEADS.loadingBeads).length).toBeGreaterThan(0);
    expect(await screen.findByText('direct supervisor bead')).toBeTruthy();
  });

  it('resolves a bead query param even when the bead is outside the list window', async () => {
    renderPage('/beads?bead=td-window-miss');

    expect(await screen.findByRole('heading', { name: 'detail-only bead' })).toBeTruthy();
    expect(screen.getAllByText(/td-window-miss/i).length).toBeGreaterThan(0);
    expect(fetchCalls.some((call) => call.path === '/v0/city/test-city/bead/td-window-miss')).toBe(
      true,
    );
  });

  it('renders dependency navigation and live-run access in the bead detail modal', async () => {
    renderPage('/beads?bead=td-bead-abc123');

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('heading', { name: 'direct supervisor bead' })).toBeTruthy();
    expect(within(dialog).getByText(BEADS.dependencies)).toBeTruthy();
    expect(within(dialog).getByText('td-parent-1')).toBeTruthy();
    expect(within(dialog).getByText(/parent bead/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: BEADS.viewLiveRun })).toBeTruthy();
  });

  it('disables the New bead control and surfaces a read-only affordance in read-only mode', async () => {
    renderPage('/beads', [], { readOnly: true });

    await screen.findByText('direct supervisor bead');

    const newBead = screen.getByRole('button', { name: BEADS.newBead }) as HTMLButtonElement;
    expect(newBead.disabled).toBe(true);
    expect(newBead.getAttribute('title')).toBe(READ_ONLY_CONTROL_TITLE);
    // The affordance carries words, not just a dimmed control (DESIGN.md §States).
    expect(screen.getByText(READ_ONLY_TEXT)).toBeTruthy();
  });

  it('disables the per-bead close action in read-only mode', async () => {
    renderPage('/beads?bead=td-bead-abc123', [], { readOnly: true });

    const dialog = await screen.findByRole('dialog');
    // Scope to the bead-action group: the modal's own dismiss control also
    // carries aria-label "Close", so locate the action-row Close (its visible
    // text is exactly "Close", unlike the "×" dismiss) and assert the write
    // there is disabled. There is no operator Claim action
    // (plasmacity-dashboard-2j8e.8) — the human is never a bead assignee.
    const closeButton = within(dialog)
      .getAllByRole('button', { name: BEADS.close })
      .find((button) => button.textContent?.trim() === BEADS.close) as HTMLButtonElement;
    expect(closeButton).toBeTruthy();
    const actions = closeButton.parentElement;
    expect(actions).not.toBeNull();
    expect(within(actions as HTMLElement).queryByRole('button', { name: 'Claim' })).toBeNull();
    expect(closeButton.disabled).toBe(true);
    // The action row carries the shared glyph+word affordance, not a bare
    // dimmed button (DESIGN.md §States have words).
    expect(within(actions as HTMLElement).getByText(READ_ONLY_TEXT)).toBeTruthy();
  });

  it('keeps the New bead control active when the dashboard is writable', async () => {
    renderPage('/beads');

    await screen.findByText('direct supervisor bead');

    expect(
      (screen.getByRole('button', { name: BEADS.newBead }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(screen.queryByText(READ_ONLY_TEXT)).toBeNull();
  });

  it('marks attention beads on the board while preserving non-attention rows', async () => {
    renderPage('/beads', [
      contributor('beads', [
        {
          id: 'beads:td-bead-abc123:ready-unclaimed',
          domain: 'beads',
          severity: 'attention',
          title: 'td-bead-abc123 unclaimed',
        },
      ]),
    ]);

    // td-bead-abc123 needs td-parent-1, so both form one dependency group.
    // The folded group row carries the mark, and so does the bead's own box
    // once the row is unfolded.
    const groupToggle = (await screen.findByText('direct supervisor bead')).closest('button');
    expect(groupToggle?.closest('li')?.getAttribute('data-attention-severity')).toBe('attention');
    fireEvent.click(groupToggle as HTMLButtonElement);
    const box = (await screen.findByTitle(BEADS.selectTitle('td-bead-abc123'))).closest('li');
    expect(box?.getAttribute('data-attention-severity')).toBe('attention');
    const parentBox = screen.getByTitle(BEADS.selectTitle('td-parent-1')).closest('li');
    expect(parentBox?.hasAttribute('data-attention-severity')).toBe(false);
  });
});

describe('BeadsPage 내 차례 on a bead with no request (ca-y1mxzx)', () => {
  it('marks the folded loose line instead of a second line for the same card', async () => {
    renderPage('/beads', [
      contributor('beads', [
        {
          id: 'beads:td-loose-1:ready-unclaimed',
          domain: 'beads',
          severity: 'watch',
          title: 'td-loose-1 맡은 담당 없음',
          href: '/beads?bead=td-loose-1',
        },
      ]),
    ]);

    const looseToggle = await screen.findByRole('button', {
      name: new RegExp(BEADS.looseTitle),
    });
    // The card is shown once — inside the folded line — and that line says so.
    expect(within(looseToggle).getByText(BEADS.looseNeedsYou(1))).toBeTruthy();
    expect(screen.queryByText(/td-loose-1 맡은 담당 없음/)).toBeNull();
    expect(screen.queryAllByText(BEADS.needsYou)).toHaveLength(0);
    // The header counts it like the menu badge does.
    expect(screen.getByText(/내 차례 1\./)).toBeTruthy();
    fireEvent.click(looseToggle);
    const box = (await screen.findByTitle(BEADS.selectTitle('td-loose-1'))).closest('li');
    expect(box?.getAttribute('data-attention-severity')).toBe('watch');
  });
});

function renderPage(
  path = '/beads',
  contributors: readonly AttentionContributor[] = [],
  options: { readOnly?: boolean } = {},
) {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      <NowProvider intervalMs={1_000_000}>
        <ReadOnlyProvider readOnly={options.readOnly ?? false}>
          <AttentionProvider contributors={contributors}>
            <BeadsPage />
          </AttentionProvider>
        </ReadOnlyProvider>
      </NowProvider>
    </MemoryRouter>,
  );
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = parsedUrl(input);
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      fetchCalls.push({ method, path: url.pathname, query: url.searchParams });

      if (url.pathname === '/v0/city/test-city/beads') {
        return jsonResponse(beadListForQuery(url.searchParams.get('type')));
      }
      if (url.pathname === '/v0/city/test-city/bead/td-window-miss') {
        return jsonResponse(
          bead({
            id: 'td-window-miss',
            title: 'detail-only bead',
            description: 'fetched by deep-link id',
          }),
        );
      }
      if (url.pathname === '/v0/city/test-city/bead/td-bead-abc123') {
        return jsonResponse(
          bead({
            id: 'td-bead-abc123',
            title: 'direct supervisor bead',
            assignee: 'mayor',
            needs: ['td-parent-1'],
          }),
        );
      }
      if (url.pathname === '/v0/city/test-city/sessions') {
        return jsonResponse({
          items: [
            {
              id: 'pc-session-1',
              session_name: 'mayor',
              alias: 'mayor',
              template: 'mayor',
              title: 'mayor',
              state: 'active',
              provider: 'claude',
              running: true,
              attached: false,
              created_at: '2026-06-01T00:00:00Z',
            },
          ],
          total: 1,
        });
      }
      if (url.pathname === '/v0/city/test-city/agents') {
        return jsonResponse({
          items: [
            {
              name: 'mayor',
              display_name: 'Mayor',
              rig: '/home/ds/east',
              available: true,
              running: true,
              state: 'active',
              suspended: false,
            },
          ],
          total: 1,
        });
      }
      if (url.pathname === '/v0/city/test-city/rigs') {
        return jsonResponse({
          items: [
            {
              name: 'east',
              path: '/home/ds/east',
              agent_count: 1,
              running_count: 1,
              suspended: false,
            },
          ],
          total: 1,
        });
      }
      throw new Error(`unexpected fetch: ${url.pathname}${url.search}`);
    }),
  );
}

function beadListForQuery(type: string | null): { items: SupervisorBead[]; total: number } {
  if (type === null || type === 'task') {
    return {
      items: [
        bead({
          id: 'td-bead-abc123',
          title: 'direct supervisor bead',
          assignee: 'mayor',
          needs: ['td-parent-1'],
        }),
        bead({
          id: 'td-noise-abc123',
          title: 'supervisor noise bead',
          labels: ['pc:session'],
        }),
        bead({
          id: 'td-parent-1',
          title: 'parent bead',
          status: 'open',
          issue_type: 'bug',
        }),
        bead({ id: 'td-loose-1', title: 'loose bead on no request' }),
      ],
      total: 4,
    };
  }
  if (type === 'bug') {
    return {
      items: [
        bead({
          id: 'td-parent-1',
          title: 'parent bead',
          status: 'open',
          issue_type: 'bug',
        }),
      ],
      total: 1,
    };
  }
  return { items: [], total: 0 };
}

function bead(overrides: Partial<SupervisorBead>): SupervisorBead {
  return {
    id: 'td-bead',
    title: 'bead',
    status: 'open',
    issue_type: 'task',
    priority: 0,
    labels: [],
    created_at: '2026-06-01T00:00:00Z',
    ...overrides,
  };
}

function beadFetches(): FetchCall[] {
  return fetchCalls.filter(
    (call) =>
      call.path === '/v0/city/test-city/beads' &&
      call.query.get('type') !== 'convoy' &&
      !call.query.has('metadata'),
  );
}

function jsonResponse(payload: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(payload), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json' },
  });
}

function parsedUrl(input: RequestInfo | URL): URL {
  const value =
    input instanceof Request ? input.url : input instanceof URL ? input.toString() : String(input);
  return new URL(value, window.location.origin);
}

function contributor(
  domain: 'beads',
  items: ReturnType<AttentionContributor['getItems']>,
): AttentionContributor {
  return {
    id: `${domain}:test`,
    domain,
    getItems: () => items,
  };
}
