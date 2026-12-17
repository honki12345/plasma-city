import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveCity } from '../api/cityBase';
import { PACK_TAB_SANDBOX, PackTabPage } from './PackTab';

const packTabs = vi.fn();

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({
    packTabs: (city: string) => packTabs(city),
    packTabDocumentUrl: (city: string, id: string) =>
      `/v0/city/${city}/pack-tabs/${encodeURIComponent(id)}/document`,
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
    packTabs.mockReset();
    packTabs.mockResolvedValue({
      tabs: [{ id: 'routing-rules', label: '업무 진행 규칙', formula: 'f', script: '/x' }],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('frames the document route in a sandbox with scripts and no same-origin', async () => {
    renderAt('/pack-tab/routing-rules');

    const frame = await screen.findByTitle('업무 진행 규칙');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('src')).toBe('/v0/city/pack-city/pack-tabs/routing-rules/document');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(PACK_TAB_SANDBOX).not.toContain('allow-same-origin');
    expect(screen.getByRole('heading').textContent).toBe('업무 진행 규칙');
  });

  it('says so when the city has no such tab', async () => {
    renderAt('/pack-tab/nope');

    expect((await screen.findByRole('alert')).textContent).toContain('nope');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('reloads the frame on 새로 고침 (a fresh frame, so a fresh script run)', async () => {
    renderAt('/pack-tab/routing-rules');

    const first = await screen.findByTitle('업무 진행 규칙');
    fireEvent.click(screen.getByRole('button', { name: '새로 고침' }));
    const second = await screen.findByTitle('업무 진행 규칙');
    expect(second).not.toBe(first);
    expect(second.getAttribute('src')).toBe(first.getAttribute('src'));
  });
});
