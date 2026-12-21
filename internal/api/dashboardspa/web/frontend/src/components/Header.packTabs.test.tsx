import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../api/cityBase';
import { AttentionProvider } from '../attention/context';
import { ThemeProvider } from '../contexts/ThemeContext';
import { ViewingAsProvider } from '../contexts/ViewingAsContext';
import { Header, packTabRoutes } from './Header';

const packTabs = vi.fn(async (_city: string) => ({
  tabs: [
    {
      id: 'routing-rules',
      label: '업무 진행 규칙',
      formula: 'card-flow',
      script: '/x/ruleboard.sh',
    },
  ],
}));

vi.mock('../api/client', () => ({
  api: {
    config: vi.fn(async () => ({
      cityName: 'pack-city',
      defaultView: null,
      enabledModules: [],
      readOnly: false,
    })),
  },
}));

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({
    listCities: vi.fn(async () => ({
      items: [{ name: 'pack-city', path: '/srv/pack-city', running: true }],
      total: 1,
    })),
    packTabs: (city: string) => packTabs(city),
  }),
}));

describe('Header pack tabs', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    });
    setActiveCity('pack-city');
  });

  afterEach(() => {
    cleanup();
  });

  it('adds one tab per /pack-tabs entry, with its label, linking to /pack-tab/:id', async () => {
    render(
      <ThemeProvider>
        <ViewingAsProvider>
          <AttentionProvider contributors={[]}>
            <MemoryRouter
              initialEntries={['/']}
              future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
            >
              <Header />
            </MemoryRouter>
          </AttentionProvider>
        </ViewingAsProvider>
      </ThemeProvider>,
    );

    const link = await screen.findByRole('link', { name: '업무 진행 규칙' });
    expect(link.getAttribute('href')).toBe('/pack-tab/routing-rules');
    expect(link.getAttribute('data-pack-tab')).toBe('true');
    expect(link.className).toContain('border-dashed');
    expect(packTabs).toHaveBeenCalledWith('pack-city');
    // The workflow & rules view is hidden from the menu.
    expect(screen.queryByRole('link', { name: '워크플로·규칙' })).toBeNull();
  });
});

describe('packTabRoutes', () => {
  it('maps tabs after the built-in routes, escaping ids and falling back to the id', () => {
    const routes = packTabRoutes([
      { id: 'a b', label: '' },
      { id: 'rules', label: 'Rules' },
    ]);
    expect(routes.map((r) => [r.to, r.label, r.pack])).toEqual([
      ['/pack-tab/a%20b', 'a b', true],
      ['/pack-tab/rules', 'Rules', true],
    ]);
    expect(routes[0]!.order).toBeGreaterThan(100);
    expect(routes[0]!.order).toBeLessThan(routes[1]!.order);
  });

  it('leaves out tabs placed in the progress screen (ca-r5naib) and keeps tabs without a place', () => {
    const routes = packTabRoutes([
      {
        id: 'routing-rules',
        label: '규칙 지도',
        place: 'progress',
        views: [{ id: 'map', label: '규칙 지도' }],
      },
      { id: 'old', label: 'Old' },
      { id: 'elsewhere', label: 'Elsewhere', place: 'header' },
    ]);
    expect(routes.map((r) => r.to)).toEqual(['/pack-tab/old', '/pack-tab/elsewhere']);
  });

  it('is empty without tabs', () => {
    expect(packTabRoutes(undefined)).toEqual([]);
    expect(packTabRoutes(null)).toEqual([]);
  });
});
