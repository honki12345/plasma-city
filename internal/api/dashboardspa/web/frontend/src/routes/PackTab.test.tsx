import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../api/cityBase';
import { PACK_TAB_SANDBOX, PackTabPage } from './PackTab';

const packTab = vi.fn();

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({
    packTab: (city: string, id: string) => packTab(city, id),
  }),
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      <Routes>
        <Route path="/pack-tab/:id" element={<PackTabPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PackTabPage', () => {
  beforeEach(() => {
    setActiveCity('pack-city');
    packTab.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the document in a sandboxed iframe (scripts, no same-origin)', async () => {
    packTab.mockResolvedValue({
      id: 'routing-rules',
      label: '업무 진행 규칙',
      html: '<!doctype html><p>rules</p>',
    });
    renderAt('/pack-tab/routing-rules');

    const frame = await screen.findByTitle('업무 진행 규칙');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('srcdoc')).toBe('<!doctype html><p>rules</p>');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(PACK_TAB_SANDBOX).not.toContain('allow-same-origin');
    expect(packTab).toHaveBeenCalledWith('pack-city', 'routing-rules');
    expect(packTab).toHaveBeenCalledTimes(1);
  });

  it('shows the script error instead of a frame', async () => {
    packTab.mockResolvedValue({
      id: 'routing-rules',
      label: 'Rules',
      html: '',
      error: 'dashboard_tab failed: exit status 4: rule file unreadable',
    });
    renderAt('/pack-tab/routing-rules');

    expect((await screen.findByRole('alert')).textContent).toContain('rule file unreadable');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('re-reads the document on 새로고침', async () => {
    packTab
      .mockResolvedValueOnce({ id: 'r', label: 'R', html: '<p>one</p>' })
      .mockResolvedValueOnce({ id: 'r', label: 'R', html: '<p>two</p>' });
    renderAt('/pack-tab/r');

    const frame = await screen.findByTitle('R');
    expect(frame.getAttribute('srcdoc')).toBe('<p>one</p>');
    await waitFor(() =>
      expect((screen.getByRole('button', { name: '새로고침' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    await waitFor(() => expect(screen.getByTitle('R').getAttribute('srcdoc')).toBe('<p>two</p>'));
    expect(packTab).toHaveBeenCalledTimes(2);
  });
});
