import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../api/cityBase';
import { AttentionProvider } from '../attention/context';
import { ThemeProvider } from '../contexts/ThemeContext';
import { ViewingAsProvider } from '../contexts/ViewingAsContext';
import { Header } from './Header';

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

  it('does not put pack tabs in the menu — they open from 진행 「규칙 전체 보기」', async () => {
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

    expect(await screen.findByRole('link', { name: '진행' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '업무 진행 규칙' })).toBeNull();
    expect(document.querySelector('a[href^="/pack-tab/"]')).toBeNull();
    expect(packTabs).not.toHaveBeenCalled();
    // The workflow & rules view is hidden from the menu.
    expect(screen.queryByRole('link', { name: '워크플로·규칙' })).toBeNull();
  });
});
