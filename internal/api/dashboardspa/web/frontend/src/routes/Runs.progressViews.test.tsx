import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { RunSummary, SourceState } from 'gas-city-dashboard-shared';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { invalidateKey } from '../api/cache';
import { setActiveCity } from '../api/cityBase';
import { AttentionProvider } from '../attention/context';
import { NowProvider } from '../contexts/NowContext';
import { RUNS } from '../lib/ko/runs';
import { progressViews, progressViewSrc } from '../runs/progressViews';
import { RunSummaryProvider } from '../runs/runSummarySubscription';
import {
  loadSupervisorRunSummaryActiveSource,
  loadSupervisorRunSummaryPreviewSource,
  loadSupervisorRunSummarySource,
} from '../supervisor/runSummary';
import { RunsPage } from './Runs';

// ca-r5naib: a pack tab placed in the progress screen
// (dashboard_tab_place = "progress") shows up as views in a picker under
// the progress title, next to 「지금 진행」, and frames its document at
// #<view>&embed.

vi.mock('../supervisor/runSummary', () => ({
  loadSupervisorRunSummaryPreviewSource: vi.fn(),
  loadSupervisorRunSummarySource: vi.fn(),
  loadSupervisorRunSummaryActiveSource: vi.fn(),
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
    { id: 'map', label: '규칙 지도' },
    { id: 'table', label: '판정 표' },
    { id: 'agents', label: '담당' },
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

describe('RunsPage view picker (ca-r5naib)', () => {
  it('offers 「지금 진행」 and each progress pack view, starting on the run map', async () => {
    mount();

    const group = await screen.findByRole('group', { name: RUNS.viewPicker });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([
      '지금 진행',
      '규칙 지도',
      '판정 표',
      '담당',
    ]);
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(buttons[1]!.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('iframe')).toBeNull();
    expect(packTabs).toHaveBeenCalledWith('pack-city');
  });

  it('frames the pack document at #<view>&embed and keeps the choice in ?view=', async () => {
    mount();

    const group = await screen.findByRole('group', { name: RUNS.viewPicker });
    fireEvent.click(within(group).getByRole('button', { name: '판정 표' }));

    const frame = await screen.findByTitle('판정 표');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('src')).toBe(
      '/v0/city/pack-city/pack-tabs/routing-rules/document#table&embed',
    );
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(screen.getByTestId('loc').textContent).toBe('/runs?view=table');
    const again = screen.getByRole('group', { name: RUNS.viewPicker });
    expect(
      within(again).getByRole('button', { name: '판정 표' }).getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(within(again).getByRole('button', { name: '지금 진행' }));
    expect(screen.getByTestId('loc').textContent).toBe('/runs');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('opens the view named in ?view= directly', async () => {
    mount('/runs?view=map');

    const frame = await screen.findByTitle('규칙 지도');
    expect(frame.getAttribute('src')).toBe(
      '/v0/city/pack-city/pack-tabs/routing-rules/document#map&embed',
    );
  });

  it('shows no picker when no pack tab is placed in the progress screen', async () => {
    packTabs.mockResolvedValue({
      tabs: [{ id: 'old', label: 'Old', formula: 'f', script: '/x' }],
    });
    mount('/runs?view=map');

    expect(await screen.findByRole('heading', { name: RUNS.title })).toBeTruthy();
    // Let the pack-tabs read settle; an unknown ?view= stays on the run map.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('group', { name: RUNS.viewPicker })).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('progressViews', () => {
  it('keeps header tabs out, falls back to the tab for a tab without views, and splits clashing ids', () => {
    const views = progressViews([
      { id: 'old', label: 'Old' },
      { id: 'routing-rules', label: '규칙 지도', place: 'progress', views: RULES_TAB.views },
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
});
