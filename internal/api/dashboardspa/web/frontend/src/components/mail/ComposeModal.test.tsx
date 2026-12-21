import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '../../contexts/ReadOnlyContext';
import { setActiveCity } from '../../api/cityBase';
import { MAIL_COMPOSE, MAIL_DRAFT } from '../../lib/ko/mail';
import { ComposeModal, resetComposeRecipients } from './ComposeModal';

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

/** 새 메일을 열면 mayor가 기본으로 골라져 있다. */
async function waitForMayorPicked() {
  const mayor = (await screen.findByRole('checkbox', { name: /mayor/ })) as HTMLInputElement;
  await waitFor(() => expect(mayor.checked).toBe(true));
}

describe('ComposeModal recipients', () => {
  beforeEach(() => {
    setActiveCity('test-city');
    window.localStorage.clear();
    resetComposeRecipients();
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

    // 받는 사람 기본값은 mayor(훈기님 요청 ca-0fpck)
    await waitForMayorPicked();
    expect((screen.getByRole('checkbox', { name: /verifier/ }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.queryByRole('checkbox', { name: /control-dispatcher/ })).toBeNull();
    expect(screen.queryByText(/mechanic|scix-worker/)).toBeNull();
  });

  it('sends the same mail once per checked agent', async () => {
    const onSent = renderModal();

    await waitForMayorPicked();
    fireEvent.click(screen.getByRole('checkbox', { name: /verifier/ }));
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

    await waitForMayorPicked();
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

    await waitForMayorPicked();
    fireEvent.click(screen.getByRole('checkbox', { name: /verifier/ }));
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
    // 목록을 못 읽어도 기본 mayor 칸은 보이고 골라져 있다 — 직접 입력과 함께 보낸다.
    expect(sendMock.mock.calls.map((call) => call[0].to).sort()).toEqual([
      'inbox.intake',
      'inbox.mayor',
    ]);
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
    await waitForMayorPicked();
    fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(sendMock.mock.calls[0]?.[0].body).toBe('봐 주세요\n\n첨부: /c/.pc/mail-attachments/x.png');
  });

  it('sends with Cmd+Enter (Ctrl+Enter on Windows) from the body, subject or recipient box (ca-6q7js)', async () => {
    const onSent = renderModal();
    await waitForMayorPicked();
    const body = screen.getByLabelText(MAIL_COMPOSE.body);
    // 빈 본문이면 보내지 않고, 그냥 Enter는 줄바꿈이다.
    fireEvent.keyDown(body, { key: 'Enter', metaKey: true });
    fireEvent.change(body, { target: { value: '본문' } });
    fireEvent.keyDown(body, { key: 'Enter' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendMock).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByLabelText(MAIL_COMPOSE.subject), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({ to: 'inbox.mayor', body: '본문' });
  });

  it('sends with Cmd+Enter when the cursor is outside the text boxes, once per press (ca-0gata1)', async () => {
    const onSent = renderModal();
    await waitForMayorPicked();
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: '본문' } });

    // 받는 사람 칸을 누른 뒤처럼 커서가 글 칸 밖에 있을 때.
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('does not send twice when Cmd+Enter is pressed inside the body box', async () => {
    const onSent = renderModal();
    await waitForMayorPicked();
    const body = screen.getByLabelText(MAIL_COMPOSE.body);
    fireEvent.change(body, { target: { value: '본문' } });
    fireEvent.keyDown(body, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('ignores Cmd+Enter outside the boxes while closed', async () => {
    renderModal(vi.fn(), false);
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('shows the send shortcut inside the send button without changing its name (ca-e9jtrp)', async () => {
    renderModal();
    await waitForMayorPicked();
    const send = screen.getByRole('button', { name: MAIL_COMPOSE.send });
    expect(send.querySelector('kbd')?.textContent).toMatch(/^(⌘|Ctrl)↵$/);
    expect(send.querySelector('kbd')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('sends after the last Hangul syllable is composed when Cmd+Enter is pressed mid-composition', async () => {
    const onSent = renderModal();
    await waitForMayorPicked();
    const body = screen.getByLabelText(MAIL_COMPOSE.body);
    fireEvent.change(body, { target: { value: '확인했어' } });
    // 「요」를 조합하는 중 Cmd+Enter: 아직 보내지 않는다.
    fireEvent.keyDown(body, { key: 'Enter', metaKey: true, isComposing: true, keyCode: 229 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendMock).not.toHaveBeenCalled();
    // 조합이 끝나 글자가 들어가면 그 글자까지 보낸다.
    fireEvent.change(body, { target: { value: '확인했어요' } });
    fireEvent.compositionEnd(body);
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({ body: '확인했어요' });
  });

  it('sends without a subject (the server names it from the body)', async () => {
    renderModal();
    const subject = (await screen.findByLabelText(MAIL_COMPOSE.subject)) as HTMLInputElement;
    expect(subject.placeholder).toBe(MAIL_COMPOSE.subjectAuto);
    await waitForMayorPicked();
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: '본문만 씁니다' } });
    const send = screen.getByRole('button', { name: MAIL_COMPOSE.send });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(sendMock).toHaveBeenCalled());
    expect(sendMock.mock.calls[0]?.[0]).toMatchObject({ subject: '', body: '본문만 씁니다' });
  });

  it('keeps the recipients saved in a draft instead of adding mayor', async () => {
    window.localStorage.setItem(
      'pc-mail-draft:test-city:compose',
      JSON.stringify({ subject: '', body: '쓰던 본문', picked: ['inbox.verifier'] }),
    );
    renderModal();

    const verifier = (await screen.findByRole('checkbox', { name: /verifier/ })) as HTMLInputElement;
    await new Promise((r) => setTimeout(r, 50));
    expect(verifier.checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: /mayor/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('picks mayor right away, before the agent list arrives', async () => {
    agentsMock.mockReturnValue(new Promise(() => {}));
    renderModal();

    // 목록 응답이 없어도 창을 연 즉시 mayor 칸이 골라져 보인다(ca-nm3ng).
    const mayor = screen.getByRole('checkbox', { name: /mayor/ }) as HTMLInputElement;
    expect(mayor.checked).toBe(true);
    fillAndSend();
    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1));
    expect(sendMock.mock.calls[0]?.[0].to).toBe('inbox.mayor');
  });

  it('shows the remembered agent list immediately when the window opens again', async () => {
    const onSent = renderModal(vi.fn(), false);
    // 메일 화면에 들어오면 창을 열기 전에 목록을 미리 읽는다.
    await waitFor(() => expect(agentsMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    agentsMock.mockReturnValue(new Promise(() => {}));
    onSent.setOpen(true);
    expect((screen.getByRole('checkbox', { name: /mayor/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: /verifier/ }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it('does not override a recipient the operator picked while the list was loading', async () => {
    let resolveList: (v: unknown) => void = () => {};
    agentsMock.mockReturnValue(new Promise((r) => (resolveList = r)));
    renderModal();

    fireEvent.click(screen.getByRole('checkbox', { name: /mayor/ }));
    resolveList({ items: [agent('inbox.mayor', true), agent('inbox.verifier', false)] });
    const verifier = (await screen.findByRole('checkbox', { name: /verifier/ })) as HTMLInputElement;
    expect(verifier.checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: /mayor/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('opens a forward with the original mail and mayor picked like a new mail', async () => {
    render(
      <ReadOnlyProvider readOnly={false}>
        <ComposeModal
          open
          onClose={vi.fn()}
          onSent={vi.fn()}
          seed={{ key: 'm9', subject: '전달: 원 제목', body: '\n\n---------- 전달한 메일 ----------\n원 본문' }}
        />
      </ReadOnlyProvider>,
    );
    expect((await screen.findByLabelText(MAIL_COMPOSE.subject) as HTMLInputElement).value).toBe('전달: 원 제목');
    expect((screen.getByLabelText(MAIL_COMPOSE.body) as HTMLTextAreaElement).value).toContain('원 본문');
    // 전달도 받는 사람 기본값은 mayor(훈기님 요청 ca-nm3ng).
    await screen.findByRole('checkbox', { name: /verifier/ });
    await new Promise((r) => setTimeout(r, 50));
    const checked = screen
      .getAllByRole('checkbox')
      .filter((c) => (c as HTMLInputElement).checked) as HTMLInputElement[];
    expect(checked).toHaveLength(1);
    expect(checked[0]?.closest('label')?.title).toBe('inbox.mayor');
  });

  it('puts the cursor in the body as soon as a new mail opens (ca-ksryp)', async () => {
    renderModal();
    const body = (await screen.findByLabelText(MAIL_COMPOSE.body)) as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(body));
  });

  it('puts the cursor at the end of a restored draft body', async () => {
    window.localStorage.setItem(
      'pc-mail-draft:test-city:compose',
      JSON.stringify({ subject: '쓰던 제목', body: '쓰던 본문' }),
    );
    renderModal();
    const body = (await screen.findByLabelText(MAIL_COMPOSE.body)) as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(body));
    expect(body.selectionStart).toBe('쓰던 본문'.length);
  });

  it('puts the cursor above the quoted mail when forwarding', async () => {
    render(
      <ReadOnlyProvider readOnly={false}>
        <ComposeModal
          open
          onClose={vi.fn()}
          onSent={vi.fn()}
          seed={{ key: 'm9', subject: '전달: 원 제목', body: '\n\n---------- 전달한 메일 ----------\n원 본문' }}
        />
      </ReadOnlyProvider>,
    );
    const body = (await screen.findByLabelText(MAIL_COMPOSE.body)) as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(body));
    expect(body.selectionStart).toBe(0);
  });

  // ca-cg84hm: 먼저 포커스하면 커서가 긴 본문 끝에 있어 브라우저가 본문을 맨 아래로 스크롤한다.
  it('moves the cursor to the top before focusing a forward, so the body stays scrolled to the top', async () => {
    const calls: string[] = [];
    const proto = HTMLTextAreaElement.prototype;
    const origSel = proto.setSelectionRange;
    const origFocus = proto.focus;
    const sel = vi.spyOn(proto, 'setSelectionRange').mockImplementation(function (
      this: HTMLTextAreaElement,
      ...args: Parameters<HTMLTextAreaElement['setSelectionRange']>
    ) {
      calls.push(`select:${args[0]}`);
      origSel.apply(this, args);
    });
    const focus = vi.spyOn(proto, 'focus').mockImplementation(function (
      this: HTMLTextAreaElement,
      ...args: Parameters<HTMLTextAreaElement['focus']>
    ) {
      calls.push('focus');
      origFocus.apply(this, args);
    });
    try {
      render(
        <ReadOnlyProvider readOnly={false}>
          <ComposeModal
            open
            onClose={vi.fn()}
            onSent={vi.fn()}
            seed={{ key: 'm9', subject: '전달: 원 제목', body: '\n\n---------- 전달한 메일 ----------\n원 본문' }}
          />
        </ReadOnlyProvider>,
      );
      const body = (await screen.findByLabelText(MAIL_COMPOSE.body)) as HTMLTextAreaElement;
      await waitFor(() => expect(document.activeElement).toBe(body));
      expect(calls.indexOf('select:0')).toBeGreaterThanOrEqual(0);
      expect(calls.indexOf('select:0')).toBeLessThan(calls.indexOf('focus'));
      expect(body.scrollTop).toBe(0);
    } finally {
      sel.mockRestore();
      focus.mockRestore();
    }
  });
});
