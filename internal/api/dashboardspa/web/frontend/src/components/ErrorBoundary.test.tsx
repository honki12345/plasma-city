import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FRAME } from '../lib/ko/frame';
import { ErrorBoundary } from './ErrorBoundary';

function BrokenChild(): never {
  throw new Error('render exploded');
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a dashboard fallback when a child render throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 202 }));
    vi.stubGlobal('fetch', fetchSpy);

    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert').textContent).toContain(FRAME.viewFailedTitle);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/client-errors',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          component: 'ErrorBoundary',
          operation: 'componentDidCatch',
          message: 'render exploded',
        }),
      }),
    );
  });
});
