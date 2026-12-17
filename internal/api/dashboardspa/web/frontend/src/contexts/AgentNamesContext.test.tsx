import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailPartyName } from '../components/mail/MailPartyName';
import { AgentNamesProvider, useAgentNames } from './AgentNamesContext';

const urls: string[] = [];

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function stubSupervisor() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      urls.push(path);
      if (path.startsWith('/v0/city/test-city/agents')) {
        return jsonResponse({
          items: [
            {
              name: 'inbox.reviewer-1',
              pool: 'inbox.reviewer',
              pack: 'inbox',
              available: true,
              running: true,
              suspended: false,
              pack_derived: true,
              state: 'active',
            },
          ],
          total: 1,
        });
      }
      if (path.startsWith('/v0/city/test-city/sessions')) {
        return jsonResponse({
          items: [
            {
              id: 'ca-wisp-6ild0',
              template: 'inbox.reviewer',
              session_name: 'inbox__reviewer-ca-wisp-6ild0',
              state: 'closed',
              provider: 'pi',
              running: false,
              attached: false,
              created_at: '2026-12-17T08:00:00Z',
              title: '',
            },
          ],
          total: 1,
        });
      }
      return jsonResponse({});
    }),
  );
}

function Probe({ raw }: { raw: string }) {
  useAgentNames([raw]);
  return <MailPartyName raw={raw} />;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  urls.length = 0;
});

describe('AgentNamesProvider', () => {
  it('names a closed pool session by its template, from the agents and all-state sessions lists', async () => {
    stubSupervisor();
    render(
      <AgentNamesProvider>
        <Probe raw="ca-wisp-6ild0" />
      </AgentNamesProvider>,
    );

    const name = await screen.findByText('reviewer');
    expect(name.getAttribute('title')).toBe('inbox.reviewer (ca-wisp-6ild0)');
    expect(urls.some((u) => u.startsWith('/v0/city/test-city/agents'))).toBe(true);
    expect(urls.some((u) => /\/v0\/city\/test-city\/sessions\?.*state=all/.test(u))).toBe(true);
  });

  it('shows the internal identity while there is no provider', () => {
    render(<MailPartyName raw="inbox.reviewer" />);
    expect(screen.getByText('inbox.reviewer').getAttribute('title')).toBeNull();
  });
});
