import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '../../contexts/ReadOnlyContext';
import { MAIL_COMPOSE } from '../../lib/ko/mail';
import { ComposeModal } from './ComposeModal';

const sendMock = vi.hoisted(() => vi.fn());
const agentsMock = vi.hoisted(() => vi.fn());

vi.mock('../../supervisor/mailWrites', () => ({
  sendSupervisorMail: sendMock,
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

function renderModal(onSent = vi.fn()) {
  render(
    <ReadOnlyProvider readOnly={false}>
      <ComposeModal open onClose={vi.fn()} onSent={onSent} />
    </ReadOnlyProvider>,
  );
  return onSent;
}

function fillAndSend() {
  fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.subject), { target: { value: '질문' } });
  fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: '본문' } });
  fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));
}

describe('ComposeModal recipients', () => {
  beforeEach(() => {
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
    expect(screen.getAllByText(MAIL_COMPOSE.statusRunning).length).toBe(2);
    expect(screen.getAllByText(MAIL_COMPOSE.statusOnDemand).length).toBe(1);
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
});
