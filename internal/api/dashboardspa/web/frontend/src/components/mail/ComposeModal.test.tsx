import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '../../contexts/ReadOnlyContext';
import { setActiveCity } from '../../api/cityBase';
import { MAIL_COMPOSE, MAIL_DRAFT } from '../../lib/ko/mail';
import { ComposeModal } from './ComposeModal';

const sendMock = vi.hoisted(() => vi.fn());
const agentsMock = vi.hoisted(() => vi.fn());

vi.mock('../../supervisor/mailWrites', () => ({
  sendSupervisorMail: sendMock,
  suggestSupervisorMailSubject: vi.fn(async () => ({ subject: '', source: 'cut' })),
}));
vi.mock('../../supervisor/agentReads', () => ({
  listSupervisorAgents: agentsMock,
}));
vi.mock('../../contexts/ViewingAsContext', () => ({
  useViewingAs: () => ({
    viewingAs: { alias: 'human', isOperator: true },
    setAlias: vi.fn(),
    resetToOperator: vi.fn(),
    aliasBuckets: [],
    aliasesLoading: false,
    sessionsUnavailable: false,
    loadAliases: vi.fn(),
  }),
}));
vi.mock('../../contexts/OperatorConfigContext', () => ({
  useOperatorConfig: () => ({
    operatorAlias: 'human',
    operatorWireAlias: 'human',
    decisionLabel: 'needs/human',
  }),
}));

function agent(name: string, running: boolean, pack: string | undefined = 'inbox') {
  return { name, pack, running, pool: undefined };
}

function renderModal(onSent = vi.fn(), open = true) {
  const view = render(
    <ReadOnlyProvider readOnly={false}>
      <ComposeModal open={open} onClose={vi.fn()} onSent={onSent} />
    </ReadOnlyProvider>,
  );
  const setOpen = (next: boolean) =>
    view.rerender(
      <ReadOnlyProvider readOnly={false}>
        <ComposeModal open={next} onClose={vi.fn()} onSent={onSent} />
      </ReadOnlyProvider>,
    );
  return Object.assign(onSent, { setOpen });
}

function fillAndSend() {
  fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.subject), { target: { value: '질문' } });
  fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: '본문' } });
  fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));
}

describe('ComposeModal recipients', () => {
  beforeEach(() => {
    setActiveCity('test-city');
    window.localStorage.clear();
    sendMock.mockReset();
    agentsMock.mockReset();
    sendMock.mockResolvedValue({ id: 'm1' });
    agentsMock.mockResolvedValue({
      items: [
        agent('inbox.mayor', true),
        agent('inbox.verifier', false),
        agent('inbox.reviewer', true),
        agent('core.control-dispatcher', true, 'core'),
      ],
    });
  });
  afterEach(cleanup);

  it('lists only the inbox pack agents as checkboxes with pack-less names and mayor checked', async () => {
    renderModal();

    const mayor = await screen.findByRole('checkbox', { name: /mayor/ });
    expect((mayor as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: /verifier/ }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.queryByRole('checkbox', { name: /control-dispatcher/ })).toBeNull();
    expect(screen.queryByText(/mechanic|scix-worker/)).toBeNull();
  });

  it('sends the same mail once per checked agent', async () => {
    const onSent = renderModal();

    fireEvent.click(await screen.findByRole('checkbox', { name: /verifier/ }));
    fillAndSend();

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(sendMock.mock.calls.map((call) => call[0].to).sort()).toEqual([
      'inbox.mayor',
      'inbox.verifier',
    ]);
    for (const call of sendMock.mock.calls) {
      expect(call[0].subject).toBe('질문');
      expect(call[0].body).toBe('본문');
    }
  });

  it('keeps direct input as a supplement and does not send twice to the same name', async () => {
    const onSent = renderModal();

    await screen.findByRole('checkbox', { name: /mayor/ });
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.to), { target: { value: 'inbox.mayor' } });
    fillAndSend();

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('reports who got the mail and who failed when only some sends succeed', async () => {
    sendMock.mockImplementation(async (mail: { to: string }) => {
      if (mail.to === 'inbox.verifier') throw new Error('nope');
      return { id: 'm1' };
    });
    const onSent = renderModal();

    fireEvent.click(await screen.findByRole('checkbox', { name: /verifier/ }));
    fillAndSend();

    expect(await screen.findByText(/보냄: inbox\.mayor/)).toBeTruthy();
    expect(screen.getByText(/실패: inbox\.verifier/)).toBeTruthy();
    expect(onSent).not.toHaveBeenCalled();
    // 간 곳(mayor)은 체크가 풀려 다시 보내도 중복되지 않는다.
    expect((screen.getByRole('checkbox', { name: /mayor/ }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it('still sends with direct input when the agent list cannot be read', async () => {
    agentsMock.mockRejectedValue(new Error('down'));
    const onSent = renderModal();

    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.to), { target: { value: 'inbox.intake' } });
    fillAndSend();

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(sendMock.mock.calls[0]?.[0].to).toBe('inbox.intake');
  });

  it('keeps a half-written mail when the window is closed by mistake and clears it after sending', async () => {
    const onSent = renderModal();

    fireEvent.click(await screen.findByRole('checkbox', { name: /verifier/ }));
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.subject), { target: { value: '쓰던 제목' } });
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: '쓰던 본문' } });

    onSent.setOpen(false);
    onSent.setOpen(true);

    expect((await screen.findByLabelText(MAIL_COMPOSE.subject) as HTMLInputElement).value).toBe('쓰던 제목');
    expect((screen.getByLabelText(MAIL_COMPOSE.body) as HTMLTextAreaElement).value).toBe('쓰던 본문');
    expect(screen.getByText(MAIL_DRAFT.restored)).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByRole('checkbox', { name: /verifier/ }) as HTMLInputElement).checked).toBe(true),
    );

    fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));

    onSent.setOpen(false);
    onSent.setOpen(true);
    expect((await screen.findByLabelText(MAIL_COMPOSE.subject) as HTMLInputElement).value).toBe('');
  });

  it('appends attached image paths to the mail body', async () => {
    window.localStorage.setItem(
      'pc-mail-draft:test-city:compose',
      JSON.stringify({
        subject: '사진',
        body: '봐 주세요',
        attachments: [
          { path: '/c/.pc/mail-attachments/x.png', name: 'x.png', url: '/u/x.png', label: '캡처.png' },
        ],
      }),
    );
    const onSent = renderModal();

    expect(await screen.findByAltText('캡처.png')).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByRole('checkbox', { name: /mayor/ }) as HTMLInputElement).checked).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(sendMock.mock.calls[0]?.[0].body).toBe('봐 주세요\n\n첨부: /c/.pc/mail-attachments/x.png');
  });

  it('suggests a subject from the body after a pause and uses it when clicked', async () => {
    const suggest = vi.fn(async () => ({ subject: '탭 줄 여백 확인 요청', source: 'ai' }));
    render(
      <ReadOnlyProvider readOnly={false}>
        <ComposeModal open onClose={vi.fn()} onSent={vi.fn()} suggestSubject={suggest} />
      </ReadOnlyProvider>,
    );
    fireEvent.change(await screen.findByLabelText(MAIL_COMPOSE.body), {
      target: { value: '탭 줄 위아래 여백이 너무 넓어 보여요. 확인 부탁드려요.' },
    });
    const chip = await screen.findByRole(
      'button',
      { name: MAIL_COMPOSE.applySuggestionLabel('탭 줄 여백 확인 요청') },
      { timeout: 3000 },
    );
    expect(suggest).toHaveBeenCalledTimes(1);
    fireEvent.click(chip);
    expect((screen.getByLabelText(MAIL_COMPOSE.subject) as HTMLInputElement).value).toBe(
      '탭 줄 여백 확인 요청',
    );
    expect(screen.queryByRole('button', { name: /제안한 제목 쓰기/ })).toBeNull();
  });

  it('does not suggest while a subject is already written', async () => {
    const suggest = vi.fn(async () => ({ subject: 'x', source: 'ai' }));
    render(
      <ReadOnlyProvider readOnly={false}>
        <ComposeModal open onClose={vi.fn()} onSent={vi.fn()} suggestSubject={suggest} />
      </ReadOnlyProvider>,
    );
    fireEvent.change(await screen.findByLabelText(MAIL_COMPOSE.subject), { target: { value: '내 제목' } });
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), {
      target: { value: '본문이 충분히 길게 쓰여 있는 경우입니다.' },
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(suggest).not.toHaveBeenCalled();
  });

  it('opens a forward with the original mail and no default recipient', async () => {
    render(
      <ReadOnlyProvider readOnly={false}>
        <ComposeModal
          open
          onClose={vi.fn()}
          onSent={vi.fn()}
          seed={{ key: 'm9', subject: '전달: 원 제목', body: '\n\n---------- 전달한 메일 ----------\n원 본문' }}
          suggestSubject={vi.fn(async () => ({ subject: 'x', source: 'cut' }))}
        />
      </ReadOnlyProvider>,
    );
    expect((await screen.findByLabelText(MAIL_COMPOSE.subject) as HTMLInputElement).value).toBe('전달: 원 제목');
    expect((screen.getByLabelText(MAIL_COMPOSE.body) as HTMLTextAreaElement).value).toContain('원 본문');
    await screen.findByRole('checkbox', { name: /mayor/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked)).toHaveLength(0);
  });
});
