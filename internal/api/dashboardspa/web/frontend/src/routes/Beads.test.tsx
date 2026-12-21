import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeadsPage } from './Beads';
import { BEADS } from '../lib/ko/beads';
import { beadStatusLabel } from '../lib/ko/common';
import { setActiveCity } from '../api/cityBase';
import { invalidate } from '../api/cache';
import { NowProvider } from '../contexts/NowContext';
import { OperatorConfigProvider } from '../contexts/OperatorConfigContext';
import type { SupervisorBead } from '../supervisor/beadReads';
import { FakeEventSource, fakeEventSources } from '../test/fakeEventSource';

const PROJECT = 'plasmacity';
const beadQueries: URLSearchParams[] = [];
const convoyQueries: URLSearchParams[] = [];
const closedRequestQueries: URLSearchParams[] = [];
const supervisorWrites: Array<{
  method: string;
  path: string;
  body?: unknown;
}> = [];
// Per-test override of the agent roster (null = the default fixture below).
let agentFixture: unknown[] | null = null;
// Per-test session roster (null = empty) and how many times it was read.
let sessionFixture: unknown[] | null = null;
let sessionReads = 0;
// Per-test fields layered over the sample bead.
let sampleOverrides: Partial<SupervisorBead> = {};

beforeEach(() => {
  setActiveCity('test-city');
  beadQueries.length = 0;
  convoyQueries.length = 0;
  closedRequestQueries.length = 0;
  agentFixture = null;
  sessionFixture = null;
  sessionReads = 0;
  sampleOverrides = {};
  supervisorWrites.length = 0;
  invalidate('beads:board:');
  invalidate('sessions');
  invalidate('agents');
  invalidate('rigs');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = parsedUrl(input);
      const method = requestMethod(input, init);
      if (url.pathname === '/v0/city/test-city/beads' && method === 'GET') {
        // The convoy read (ca-y1mxzx) is its own small query; keep the board
        // reads separate so their counts stay exact.
        if (url.searchParams.get('type') === 'convoy') convoyQueries.push(url.searchParams);
        else if (url.searchParams.has('metadata')) closedRequestQueries.push(url.searchParams);
        else beadQueries.push(url.searchParams);
        return jsonResponse(beadListPayload(url.searchParams.has('type') ? [] : [sampleBead()]));
      }
      if (url.pathname === '/v0/city/test-city/beads' && method === 'POST') {
        supervisorWrites.push({
          method,
          path: url.pathname,
          body: await requestJson(input, init),
        });
        return jsonResponse(
          {
            id: `${PROJECT}-0002`,
            title: 'Route failing work',
            status: 'open',
            priority: 0,
            issue_type: 'task',
            labels: [],
            created_at: '2026-01-01T01:00:00Z',
          },
          { status: 201 },
        );
      }
      if (url.pathname === '/v0/city/test-city/sling' && method === 'POST') {
        supervisorWrites.push({
          method,
          path: url.pathname,
          body: await requestJson(input, init),
        });
        return jsonResponse({ status: 'ok', bead: `${PROJECT}-0002`, target: 'mayor' });
      }
      if (url.pathname === '/v0/city/test-city/bead/plasmacity-0001' && method === 'GET') {
        // The detail modal fetches the bead by id when it opens before the
        // board's full row is in state. Serve the full bead so the modal
        // renders deterministically regardless of load ordering.
        return jsonResponse(sampleBead());
      }
      if (url.pathname === '/v0/city/test-city/bead/plasmacity-0001' && method === 'PATCH') {
        supervisorWrites.push({
          method,
          path: url.pathname,
          body: await requestJson(input, init),
        });
        return jsonResponse({ status: 'ok' });
      }
      if (url.pathname === '/v0/city/test-city/bead/plasmacity-0001/close' && method === 'POST') {
        supervisorWrites.push({ method, path: url.pathname });
        return jsonResponse({ status: 'closed' });
      }
      if (url.pathname === '/v0/city/test-city/sessions') {
        sessionReads += 1;
        const items = sessionFixture ?? [];
        return jsonResponse({ items, total: items.length });
      }
      if (url.pathname === '/v0/city/test-city/agents') {
        // Agents report `rig` as filesystem PATHS (not names), and one runs in
        // a directory (plasmacity-main) that is not a registered rig — exactly the
        // shapes the dropdown must canonicalize away.
        const items = agentFixture ?? [
          agent('mayor', '/home/ds/east'),
          agent('west/mechanic', '/home/ds/west'),
          agent('janitor', '/home/ds/plasmacity-main'),
        ];
        return jsonResponse({ items, total: items.length });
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
            {
              name: 'west',
              path: '/home/ds/west',
              agent_count: 1,
              running_count: 1,
              suspended: false,
            },
          ],
          total: 2,
        });
      }
      throw new Error(`unexpected fetch: ${url.pathname}${url.search}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fakeEventSources.length = 0;
});

describe('BeadsPage', () => {
  it('renders the dependency-group list (no status board) with no board/list switch', async () => {
    renderPage();

    await screen.findByRole('heading', { name: BEADS.title });
    const groups = await screen.findByRole('list', { name: BEADS.groupsAria });

    expect(groups).not.toBeNull();
    // The old per-rig status board is gone (ca-l7x0z).
    expect(screen.queryByRole('region', { name: PROJECT })).toBeNull();
    // A bead with no dependency sits in the folded 「따로 있는 비즈」 row.
    expect(screen.queryByText('Sample bead')).toBeNull();
    await showSampleBead();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: /view/i })).toBeNull();
    expect(screen.getByRole('button', { name: BEADS.newBead })).toBeTruthy();
  });

  it('requests direct supervisor current engineering beads without type fan-out or closed history', async () => {
    renderPage();

    await showSampleBead();

    // One windowed read plus the dedicated in-progress leg (gp-6xd F1) —
    // never a per-type fan-out or a closed-history scan.
    expect(beadQueries.length).toBe(2);
    const [query, inProgressLeg] = beadQueries;
    expect(query?.get('limit')).toBe('1000');
    expect(query?.has('all')).toBe(false);
    expect(query?.has('type')).toBe(false);
    expect(query?.has('showAll')).toBe(false);
    expect(inProgressLeg?.get('status')).toBe('in_progress');
    expect(inProgressLeg?.has('all')).toBe(false);
    expect(inProgressLeg?.has('type')).toBe(false);
  });

  it('reads the open input convoys once to tie a continued request to its run', async () => {
    renderPage();

    await showSampleBead();
    await waitFor(() => expect(convoyQueries.length).toBe(1));
    expect(convoyQueries[0]?.get('status')).toBe('open');
    expect(convoyQueries[0]?.has('all')).toBe(false);
  });

  it('offers request-level 진행 중 · 끝남 controls instead of bead statuses', async () => {
    renderPage();

    await showSampleBead();
    const active = screen.getByRole('button', { name: /^진행 중/ });
    expect(active.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /^끝남/ }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(screen.queryByRole('button', { name: beadStatusLabel('blocked') })).toBeNull();
    expect(screen.queryByRole('button', { name: beadStatusLabel('open') })).toBeNull();
  });

  it('refetches with all=true when the operator activates the closed status control', async () => {
    renderPage();

    await showSampleBead();
    expect(beadQueries.length).toBe(2);
    for (const query of beadQueries) {
      expect(query.has('all')).toBe(false);
    }

    fireEvent.click(screen.getByRole('button', { name: /^끝남/ }));

    // Activating `closed` flips the data scope, forcing exactly one fresh
    // read (window + in-progress leg) whose window now carries all=true
    // (closed beads included). The leg never carries all — in-progress work is
    // never closed.
    await waitFor(() => expect(beadQueries.length).toBe(4));
    const closedQuery = beadQueries.at(-2);
    expect(closedQuery?.get('all')).toBe('true');
    // 끝남 also reads the finished request cards whole (ca-y1mxzx): the
    // closed window is mostly run steps.
    await waitFor(() => expect(closedRequestQueries.length).toBe(1));
    expect(closedRequestQueries[0]?.get('status')).toBe('closed');
    expect(closedRequestQueries[0]?.get('metadata')).toBe('intake.source=입구창');
    expect(closedQuery?.has('type')).toBe(false);
    expect(beadQueries.at(-1)?.has('all')).toBe(false);

    // Deactivating `closed` must revert to an open-only fetch — otherwise the
    // chip would read inactive while the board silently keeps scanning closed
    // history (the showClosed/chip desync this dual-state wiring must avoid).
    fireEvent.click(screen.getByRole('button', { name: /^끝남/ }));
    await waitFor(() => expect(beadQueries.length).toBe(6));
    const reopenedQuery = beadQueries.at(-2);
    expect(reopenedQuery?.has('all')).toBe(false);
    expect(reopenedQuery?.has('type')).toBe(false);
  });

  it('passes the selected rig to the generated supervisor bead query', async () => {
    renderPage();

    await showSampleBead();
    fireEvent.change(screen.getByLabelText(BEADS.rigFilterAria), {
      target: { value: 'east' },
    });

    await waitFor(() => expect(beadQueries.length).toBe(4));
    // Both legs of the fresh read carry the rig filter.
    const latestQuery = beadQueries.at(-1);
    expect(latestQuery?.get('rig')).toBe('east');
    expect(latestQuery?.has('all')).toBe(false);
    expect(latestQuery?.has('type')).toBe(false);
    expect(beadQueries.at(-2)?.get('rig')).toBe('east');
  });

  it('lists only real rig names in the rig dropdown — no filesystem paths or non-rig dirs', async () => {
    renderPage();

    await showSampleBead();
    const select = (await screen.findByLabelText(BEADS.rigFilterAria)) as HTMLSelectElement;
    const optionLabels = Array.from(select.options).map((option) => option.textContent ?? '');

    expect(optionLabels).toEqual([BEADS.allRigs, 'east', 'west']);
    for (const label of optionLabels) {
      expect(label).not.toContain('/home/ds');
      expect(label).not.toContain('plasmacity-main');
    }
    // The option *values* (what the supervisor query receives) are rig names too.
    const optionValues = Array.from(select.options)
      .map((option) => option.value)
      .filter((value) => value.length > 0);
    expect(optionValues).toEqual(['east', 'west']);
  });

  it('deep-links to and selects a bead from the bead query param', async () => {
    renderPage('/beads?bead=plasmacity-0001');

    const selected = await screen.findByTitle(BEADS.selectTitle('plasmacity-0001'));
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Sample bead' })).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByText('plasmacity-0001')).toBeTruthy();
  });

  it('creates and slings a bead directly through the supervisor API', async () => {
    renderPage();

    await showSampleBead();
    fireEvent.click(screen.getByRole('button', { name: BEADS.newBead }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(BEADS.formTitle), {
      target: { value: 'Route failing work' },
    });
    fireEvent.change(within(dialog).getByLabelText(BEADS.formBody), {
      target: { value: 'Please investigate the failed deployment.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: BEADS.createAndSling }));

    expect(await screen.findByText(BEADS.createdMessage('plasmacity-0002', 'mayor'))).toBeTruthy();
    expect(supervisorWrites).toEqual([
      {
        method: 'POST',
        path: '/v0/city/test-city/beads',
        body: {
          title: 'Route failing work',
          description: 'Please investigate the failed deployment.',
        },
      },
      {
        method: 'POST',
        path: '/v0/city/test-city/sling',
        body: {
          bead: 'plasmacity-0002',
          rig: 'east',
          target: 'mayor',
        },
      },
    ]);
  });

  it('defaults a new card to a city-scoped mayor even when rigs exist', async () => {
    // Plasma City's mayor is pack-qualified (inbox.mayor) and has no rig, and
    // it is not first in the roster.
    agentFixture = [agent('west/mechanic', '/home/ds/west'), agent('inbox.mayor', '')];
    renderPage();

    await showSampleBead();
    fireEvent.click(screen.getByRole('button', { name: BEADS.newBead }));

    const dialog = await screen.findByRole('dialog');
    const agentSelect = within(dialog).getByLabelText(BEADS.formAgent) as HTMLSelectElement;
    expect(agentSelect.value).toBe('inbox.mayor');
    const rigSelect = within(dialog).getByLabelText(BEADS.rig) as HTMLSelectElement;
    expect(rigSelect.value).toBe('');
    fireEvent.change(within(dialog).getByLabelText(BEADS.formTitle), {
      target: { value: 'Ask the mayor' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: BEADS.createAndSling }));

    expect(
      await screen.findByText(BEADS.createdMessage('plasmacity-0002', 'inbox.mayor')),
    ).toBeTruthy();
    expect(supervisorWrites.at(-1)).toEqual({
      method: 'POST',
      path: '/v0/city/test-city/sling',
      body: { bead: 'plasmacity-0002', target: 'inbox.mayor' },
    });
  });

  it('re-reads sessions on a bead event so a worker spawned after page open is found', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const now = Date.now();
    // A pool worker claims the card after the page opened: the first roster
    // read does not know its session yet.
    sampleOverrides = {
      status: 'in_progress',
      assignee: 'ca-wisp-late',
      updated_at: new Date(now - 2 * 60 * 1000).toISOString(),
      metadata: { 'pc.session_id': 'ca-wisp-late' },
    };
    renderPage();

    await showSampleBead();
    await screen.findByText(/ca-wisp-late의 살아 있는 세션 없음/);
    const readsBefore = sessionReads;

    sessionFixture = [
      {
        id: 'ca-wisp-late',
        session_name: 'inbox__impl-ca-wisp-late',
        template: 'inbox.impl',
        state: 'active',
        last_active: new Date(now - 60 * 1000).toISOString(),
      },
    ];
    act(() => {
      fakeEventSources[0]?.open();
      fakeEventSources[0]?.emit({ type: 'bead.updated' });
    });

    await waitFor(() => expect(sessionReads).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(screen.queryByText(/살아 있는 세션 없음/)).toBeNull());
    expect(screen.getByText(/ca-wisp-late · .*활동/)).toBeTruthy();
  });

  it('closes beads directly through the supervisor API', async () => {
    renderPage('/beads?bead=plasmacity-0001');

    const detailDialog = await screen.findByRole('dialog');
    // No operator Claim affordance: the human is never a bead assignee
    // (plasmacity-dashboard-2j8e.8).
    expect(within(detailDialog).queryByRole('button', { name: /^claim$/i })).toBeNull();

    const closeButton = within(detailDialog)
      .getAllByRole('button', { name: BEADS.close })
      .find((button) => button.textContent?.trim() === BEADS.close);
    expect(closeButton).toBeTruthy();
    fireEvent.click(closeButton as HTMLButtonElement);

    const closeDialog = await screen.findByRole('heading', {
      name: BEADS.closeTitle('plasmacity-0001'),
    });
    const modal = closeDialog.closest('[role="dialog"]');
    expect(modal).toBeTruthy();
    fireEvent.click(within(modal as HTMLElement).getByRole('button', { name: BEADS.closeBead }));

    await screen.findByText(BEADS.closedMessage('plasmacity-0001'));
    await waitFor(() => {
      expect(supervisorWrites).toEqual([
        {
          method: 'POST',
          path: '/v0/city/test-city/bead/plasmacity-0001/close',
        },
      ]);
    });
  });
});

/** The sample bead has no dependency: unfold 「따로 있는 비즈」 and wait for it. */
async function showSampleBead() {
  const loose = await screen.findByRole('button', { name: new RegExp(BEADS.looseTitle) });
  if (loose.getAttribute('aria-expanded') !== 'true') fireEvent.click(loose);
  return screen.findByText('Sample bead');
}

function renderPage(path = '/beads') {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      <NowProvider intervalMs={1_000_000}>
        <OperatorConfigProvider
          operator={{
            operatorAlias: 'stephanie',
            operatorWireAlias: 'human',
            decisionLabel: 'needs/stephanie',
          }}
        >
          <BeadsPage />
        </OperatorConfigProvider>
      </NowProvider>
    </MemoryRouter>,
  );
}

function jsonResponse(payload: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(payload), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json' },
  });
}

function beadListPayload(items: ReadonlyArray<SupervisorBead>): {
  items: ReadonlyArray<SupervisorBead>;
  total: number;
} {
  return { items, total: items.length };
}

function sampleBead(): SupervisorBead {
  return {
    id: `${PROJECT}-0001`,
    title: 'Sample bead',
    // The board fetch returns full beads (description included). Carrying it
    // here lets the detail modal render from the pre-loaded row and skip the
    // by-id detail fetch (useBeadDetail's `description` freshness signal),
    // matching the production path.
    description: 'Sample bead description.',
    status: 'open',
    priority: 0,
    issue_type: 'task',
    assignee: 'mayor',
    labels: [],
    created_at: '2026-01-01T00:00:00Z',
    ...sampleOverrides,
  };
}

function agent(name: string, rig: string): unknown {
  return {
    name,
    display_name: name,
    rig,
    available: true,
    running: true,
    state: 'active',
    suspended: false,
  };
}

function parsedUrl(input: RequestInfo | URL): URL {
  const value =
    input instanceof Request ? input.url : input instanceof URL ? input.toString() : String(input);
  return new URL(value, window.location.origin);
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (input instanceof Request) return input.method;
  return init?.method ?? 'GET';
}

async function requestJson(input: RequestInfo | URL, init?: RequestInit): Promise<unknown> {
  if (input instanceof Request) {
    return input.clone().json() as Promise<unknown>;
  }
  const body = init?.body;
  if (typeof body !== 'string') return undefined;
  return JSON.parse(body) as unknown;
}
