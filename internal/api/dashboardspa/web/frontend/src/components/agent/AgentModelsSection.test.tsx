import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionResponse } from 'gas-city-dashboard-shared/pc-supervisor';
import { invalidate } from '../../api/cache';
import { ReadOnlyProvider } from '../../contexts/ReadOnlyContext';
import { resetSupervisorApiForTests } from '../../supervisor/client';
import {
  AgentModelsSection,
  choiceLabel,
  groupChoices,
  shortModelLabel,
} from './AgentModelsSection';

interface Choice {
  value: string;
  label: string;
  model?: string;
  thinking?: string;
  reasoning?: boolean;
}

const CHOICES: Choice[] = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (하네스)' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (하네스)' },
  { value: 'gemini-4-neon', label: 'Gemini 4 Neon (하네스)' },
];

const ASTRA = 'GPT 6.3 Astra (하네스)';
const THINKING_CHOICES: Choice[] = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (하네스)' },
  { value: 'gpt-6.3-astra', label: ASTRA, model: 'gpt-6.3-astra', reasoning: true },
  ...['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((level) => ({
    value: `gpt-6.3-astra:${level}`,
    label: ASTRA,
    model: 'gpt-6.3-astra',
    thinking: level,
    reasoning: true,
  })),
];

function item(name: string, model: string, choices: Choice[] = CHOICES) {
  return {
    name,
    provider: 'pi',
    model,
    default_model: 'claude-opus-5-5',
    choices,
  };
}

interface Put {
  body: unknown;
  gcRequest: string | null;
}

const puts: Put[] = [];
let models: ReturnType<typeof item>[] = [];
let putStatus = 200;

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(request.url, window.location.origin);
      if (url.pathname === '/v0/city/test-city/agent-models' && request.method === 'GET') {
        return json({ items: models });
      }
      if (url.pathname === '/v0/city/test-city/agent-models' && request.method === 'PUT') {
        const body = (await request.clone().json()) as { name: string; model: string };
        puts.push({ body, gcRequest: request.headers.get('X-GC-Request') });
        if (putStatus !== 200) {
          return json(
            { title: 'Bad Request', status: putStatus, detail: 'invalid model' },
            putStatus,
          );
        }
        models = models.map((m) => (m.name === body.name ? { ...m, model: body.model } : m));
        return json({ status: 'ok', name: body.name, model: body.model });
      }
      throw new Error(`unexpected fetch: ${request.method} ${url.pathname}`);
    }),
  );
  resetSupervisorApiForTests();
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function session(template: string, running: boolean): SessionResponse {
  return {
    id: `pc-${template}-${running ? 'r' : 's'}`,
    session_name: template,
    template,
    state: running ? 'active' : 'asleep',
    running,
  } as SessionResponse;
}

beforeEach(() => {
  puts.length = 0;
  putStatus = 200;
  models = [
    item('inbox.verifier', 'claude-opus-5-5'),
    item('inbox.mayor', 'claude-opus-5-5'),
    item('inbox.intake', 'claude-opus-5-5'),
    item('inbox.impl', 'claude-opus-5-5'),
  ];
  invalidate('agent-models');
  stubFetch();
});

afterEach(() => {
  cleanup();
  resetSupervisorApiForTests();
  vi.unstubAllGlobals();
});

describe('AgentModelsSection', () => {
  it('shortens model labels for the table', () => {
    expect(shortModelLabel('Claude Opus 5.5 (하네스)')).toBe('Opus 5.5');
    expect(shortModelLabel('Gemini 4 Neon (하네스)')).toBe('Gemini 4 Neon');
    expect(shortModelLabel('gpt-oss:20b')).toBe('gpt-oss:20b');
  });

  it('lists agents in workflow order with their current model', async () => {
    render(<AgentModelsSection sessions={[]} />);
    const select = await screen.findByRole('combobox', { name: '검증 모델' });
    expect((select as HTMLSelectElement).value).toBe('claude-opus-5-5');
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Opus 5.5', 'Sonnet 5.5', 'Gemini 4 Neon']);

    const rows = document.querySelectorAll('[data-agent-model]');
    expect(Array.from(rows).map((r) => r.getAttribute('data-agent-model'))).toEqual([
      'inbox.intake',
      'inbox.impl',
      'inbox.verifier',
      'inbox.mayor',
    ]);
  });

  it('saves the chosen model and says when it applies', async () => {
    render(
      <AgentModelsSection
        sessions={[
          session('inbox.verifier', true),
          session('inbox.verifier', true),
          session('inbox.verifier', false),
          session('inbox.impl', true),
        ]}
      />,
    );
    const select = await screen.findByRole('combobox', { name: '검증 모델' });
    fireEvent.change(select, { target: { value: 'claude-sonnet-5-5' } });

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({
      body: { name: 'inbox.verifier', model: 'claude-sonnet-5-5' },
      gcRequest: 'dashboard',
    });
    expect(
      await screen.findByText(
        '저장함 · 지금 일하는 검증 세션 2개는 하던 카드를 끝낼 때까지 Opus 5.5 · 새로 뜨는 검증 세션부터 Sonnet 5.5',
      ),
    ).toBeDefined();
    await waitFor(() =>
      expect((screen.getByRole('combobox', { name: '검증 모델' }) as HTMLSelectElement).value).toBe(
        'claude-sonnet-5-5',
      ),
    );
    expect(screen.getByText('바뀜')).toBeDefined();
  });

  it('labels thinking levels and groups them per model', () => {
    expect(choiceLabel(THINKING_CHOICES[0]!)).toBe('Opus 5.5');
    expect(choiceLabel(THINKING_CHOICES[1]!)).toBe('GPT 6.3 Astra · 기본');
    expect(choiceLabel(THINKING_CHOICES[5]!)).toBe('GPT 6.3 Astra · 보통');
    const groups = groupChoices(THINKING_CHOICES);
    expect(groups.map((g) => [g.label, g.choices.length])).toEqual([
      [undefined, 1],
      ['GPT 6.3 Astra', 8],
    ]);
  });

  it('picks model and thinking level in one select', async () => {
    models = [item('inbox.impl', 'gpt-6.3-astra:medium', THINKING_CHOICES)];
    render(<AgentModelsSection sessions={[]} />);
    const select = (await screen.findByRole('combobox', {
      name: '구현 모델',
    })) as HTMLSelectElement;
    expect(select.value).toBe('gpt-6.3-astra:medium');
    expect(select.selectedOptions[0]?.textContent).toBe('GPT 6.3 Astra · 보통');
    const group = select.querySelector('optgroup');
    expect(group?.getAttribute('label')).toBe('GPT 6.3 Astra');
    expect(Array.from(group?.querySelectorAll('option') ?? []).map((o) => o.textContent)).toEqual([
      'GPT 6.3 Astra · 기본',
      'GPT 6.3 Astra · 끄기',
      'GPT 6.3 Astra · 아주 낮게',
      'GPT 6.3 Astra · 낮게',
      'GPT 6.3 Astra · 보통',
      'GPT 6.3 Astra · 높게',
      'GPT 6.3 Astra · 더 높게',
      'GPT 6.3 Astra · 최대',
    ]);

    fireEvent.change(select, { target: { value: 'gpt-6.3-astra:high' } });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.body).toEqual({ name: 'inbox.impl', model: 'gpt-6.3-astra:high' });
    expect(
      await screen.findByText('저장함 · 새로 뜨는 구현 세션부터 GPT 6.3 Astra · 높게'),
    ).toBeDefined();
  });

  it('shows the error when saving fails', async () => {
    putStatus = 400;
    render(<AgentModelsSection sessions={[]} />);
    const select = await screen.findByRole('combobox', { name: '구현 모델' });
    fireEvent.change(select, { target: { value: 'gemini-4-neon' } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('구현 모델을 저장하지 못했습니다');
  });

  it('disables the selects in read-only mode', async () => {
    render(
      <ReadOnlyProvider readOnly>
        <AgentModelsSection sessions={[]} />
      </ReadOnlyProvider>,
    );
    const select = await screen.findByRole('combobox', { name: '검증 모델' });
    expect((select as HTMLSelectElement).disabled).toBe(true);
  });
});
