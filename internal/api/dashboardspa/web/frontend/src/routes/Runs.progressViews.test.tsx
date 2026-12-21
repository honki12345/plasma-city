import { cleanup, render, screen, within } from '@testing-library/react';
import type { RunSummary, SourceState } from 'gas-city-dashboard-shared';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { invalidateKey } from '../api/cache';
import { setActiveCity } from '../api/cityBase';
import { AttentionProvider } from '../attention/context';
import { NowProvider } from '../contexts/NowContext';
import { RUN_LIST, RUNS } from '../lib/ko/runs';
import { mainProgressView, progressViews, progressViewSrc } from '../runs/progressViews';
import { RunSummaryProvider } from '../runs/runSummarySubscription';
import {
  loadSupervisorRunSummaryActiveSource,
  loadSupervisorRunSummaryPreviewSource,
  loadSupervisorRunSummarySource,
} from '../supervisor/runSummary';
import { RunsPage } from './Runs';

// ca-r5naib → ca-qsaiha.2: a pack tab placed in the progress screen
// (dashboard_tab_place = "progress") is the screen's main view — its first
// view framed at #<view>&embed — with no view picker, and 「지금 진행」
// lists the runs in flight under it.

vi.mock('../supervisor/runSummary', () => ({
  loadSupervisorRunSummaryPreviewSource: vi.fn(),
  loadSupervisorRunSummarySource: vi.fn(),
  loadSupervisorRunSummaryActiveSource: vi.fn(),
}));

vi.mock('../supervisor/beadReads', () => ({
  listSupervisorBeads: vi.fn(async () => ({ items: [], total: 0 })),
  listSupervisorConvoys: vi.fn(async () => []),
}));

vi.mock('../hooks/useGcEvents', () => ({
  useGcEventRefresh: vi.fn(() => 'open' as const),
}));

const packTabs = vi.fn();

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({
    packTabs: (city: string) => packTabs(city),
    packTabDocumentUrl: (city: string, id: string) =>
      `/v0/city/${city}/pack-tabs/${encodeURIComponent(id)}/document`,
  }),
}));

function emptyRuns(): SourceState<RunSummary> {
  return {
    source: 'runs',
    status: 'fresh',
    fetchedAt: '2026-12-21T00:00:00.000Z',
    staleAt: '2026-12-21T00:01:00.000Z',
    error: { kind: 'none' },
    data: {
      totalActive: 0,
      totalHistorical: 0,
      historicalLanes: [],
      blockedLanes: [],
      runCounts: {
        total: 0,
        visible: 0,
        prReview: 0,
        designReview: 0,
        bugfix: 0,
        blocked: 0,
        other: 0,
      },
      lanes: [],
      recentChanges: [],
      census: { status: 'unavailable', error: 'run health has not been derived' },
    },
  };
}

const RULES_TAB = {
  id: 'routing-rules',
  label: '규칙 지도',
  formula: 'inbox-card',
  script: '/x/ruleboard.sh',
  place: 'progress',
  views: [
    { id: 'table', label: '판정 표' },
    { id: 'map', label: '규칙 지도' },
  ],
};

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{loc.pathname + loc.search}</output>;
}

function mount(path = '/runs') {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      <NowProvider intervalMs={1_000_000}>
        <AttentionProvider contributors={[]}>
          <RunSummaryProvider>
            <RunsPage />
            <LocationProbe />
          </RunSummaryProvider>
        </AttentionProvider>
      </NowProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  setActiveCity('pack-city');
  invalidateKey('runs:summary:pack-city');
  invalidateKey('pack-tabs:pack-city');
  for (const m of [
    loadSupervisorRunSummaryPreviewSource,
    loadSupervisorRunSummarySource,
    loadSupervisorRunSummaryActiveSource,
  ] as Mock[]) {
    m.mockReset();
    m.mockResolvedValue(emptyRuns());
  }
  packTabs.mockReset();
  packTabs.mockResolvedValue({ tabs: [RULES_TAB] });
});

afterEach(() => {
  cleanup();
});

describe('RunsPage one screen (ca-qsaiha.2)', () => {
  it('frames the first progress view at #<view>&embed above 지금 진행, with no view picker', async () => {
    mount();

    const frame = await screen.findByTitle('판정 표');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('src')).toBe(
      '/v0/city/pack-city/pack-tabs/routing-rules/document#table&embed',
    );
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(packTabs).toHaveBeenCalledWith('pack-city');
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('button', { name: '지금 진행' })).toBeNull();
    // Only the main view is framed; 지금 진행 sits under it.
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    const list = await screen.findByRole('region', { name: RUN_LIST.region });
    expect(within(list).getByText(RUN_LIST.empty)).toBeTruthy();
    expect(frame.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens an old ?view= link on the same one screen', async () => {
    mount('/runs?view=map');

    const frame = await screen.findByTitle('판정 표');
    expect(frame.getAttribute('src')).toBe(
      '/v0/city/pack-city/pack-tabs/routing-rules/document#table&embed',
    );
    expect(screen.queryByTitle('규칙 지도')).toBeNull();
  });

  it('shows 지금 진행 alone when no pack tab is placed in the progress screen', async () => {
    packTabs.mockResolvedValue({
      tabs: [{ id: 'old', label: 'Old', formula: 'f', script: '/x' }],
    });
    mount();

    expect(await screen.findByRole('heading', { name: RUNS.title })).toBeTruthy();
    expect(await screen.findByRole('region', { name: RUN_LIST.region })).toBeTruthy();
    // Let the pack-tabs read settle; nothing is framed.
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('progressViews', () => {
  it('keeps header tabs out, falls back to the tab for a tab without views, and splits clashing ids', () => {
    const views = progressViews([
      { id: 'old', label: 'Old' },
      {
        id: 'routing-rules',
        label: '규칙 지도',
        place: 'progress',
        views: [
          { id: 'map', label: '규칙 지도' },
          { id: 'table', label: '판정 표' },
          { id: 'agents', label: '담당' },
        ],
      },
      { id: 'second', label: '둘째', place: 'progress', views: [{ id: 'map', label: '' }] },
      { id: 'plain', label: '', place: ' progress ' },
    ]);
    expect(views.map((v) => [v.key, v.label, v.tabId, v.fragment])).toEqual([
      ['map', '규칙 지도', 'routing-rules', 'map'],
      ['table', '판정 표', 'routing-rules', 'table'],
      ['agents', '담당', 'routing-rules', 'agents'],
      ['second.map', 'map', 'second', 'map'],
      ['plain', 'plain', 'plain', null],
    ]);
    expect(progressViewSrc('/doc', views[1]!)).toBe('/doc#table&embed');
    expect(progressViewSrc('/doc', views[4]!)).toBe('/doc');
    expect(progressViews(undefined)).toEqual([]);
  });

  it('takes the first progress view as the main view', () => {
    expect(mainProgressView([{ id: 'old', label: 'Old' }, RULES_TAB])?.key).toBe('table');
    expect(mainProgressView([{ id: 'old', label: 'Old' }])).toBeNull();
    expect(mainProgressView(undefined)).toBeNull();
  });
});
