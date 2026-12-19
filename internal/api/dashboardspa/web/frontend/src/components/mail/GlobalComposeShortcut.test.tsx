import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '../../contexts/ReadOnlyContext';
import { setActiveCity } from '../../api/cityBase';
import { MAIL_COMPOSE } from '../../lib/ko/mail';
import { resetComposeRecipients } from './ComposeModal';
import { GlobalComposeShortcut } from './GlobalComposeShortcut';

const agentsMock = vi.hoisted(() => vi.fn());
const viewingAs = vi.hoisted(() => ({ alias: 'human', isOperator: true }));

vi.mock('../../supervisor/mailWrites', () => ({ sendSupervisorMail: vi.fn() }));
vi.mock('../../supervisor/agentReads', () => ({ listSupervisorAgents: agentsMock }));
vi.mock('../../contexts/ViewingAsContext', () => ({
  useViewingAs: () => ({
    viewingAs,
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

function renderAt(path: string, readOnly = false) {
  render(
    <MemoryRouter initialEntries={[path]} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <ReadOnlyProvider readOnly={readOnly}>
        <input aria-label="검색" />
        <GlobalComposeShortcut />
      </ReadOnlyProvider>
    </MemoryRouter>,
  );
}

describe('GlobalComposeShortcut (C on tabs other than mail)', () => {
  beforeEach(() => {
    setActiveCity('test-city');
    window.localStorage.clear();
    resetComposeRecipients();
    agentsMock.mockReset();
    agentsMock.mockResolvedValue({ items: [{ name: 'inbox.mayor', pack: 'inbox', running: true }] });
    viewingAs.isOperator = true;
  });
  afterEach(() => cleanup());

  it('opens a new mail with C on the cards tab and closes it with Esc', async () => {
    renderAt('/beads');
    expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull();

    // 한글 자판(ㅊ)도 같은 자리 키면 열린다.
    fireEvent.keyDown(window, { key: 'ㅊ', code: 'KeyC' });
    expect(await screen.findByLabelText(MAIL_COMPOSE.subject)).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull());
  });

  it('ignores C while typing, with Cmd+C, on the mail tab, in read-only mode and when reading as someone else', async () => {
    renderAt('/runs');
    fireEvent.keyDown(screen.getByLabelText('검색'), { key: 'c', code: 'KeyC' });
    fireEvent.keyDown(window, { key: 'c', code: 'KeyC', metaKey: true });
    cleanup();

    // 메일 탭은 메일 화면이 같은 단축키를 맡는다.
    renderAt('/mail');
    fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });
    cleanup();

    renderAt('/agents', true);
    fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });
    cleanup();

    viewingAs.isOperator = false;
    renderAt('/agents');
    fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });

    // 창 코드는 나중에 읽으므로 잠깐 기다려도 열리지 않아야 한다.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull();
  });

  it('does not stack a new mail window over another open dialog', async () => {
    renderAt('/beads');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    try {
      fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull();
    } finally {
      dialog.remove();
    }
  });
});
