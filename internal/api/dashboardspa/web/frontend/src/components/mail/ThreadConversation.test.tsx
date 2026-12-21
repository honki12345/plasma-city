import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SupervisorMailItem } from '../../supervisor/mailReads';
import { MAIL, MAIL_ATTACH } from '../../lib/ko/mail';
import { PROMPT_INJECTION_NOTICE } from '../../lib/constants';
import {
  ThreadConversation,
  defaultExpandedIds,
  firstLine,
  isReminderMail,
  threadSubjectKey,
} from './ThreadConversation';
import { mailInitial } from './MailAvatar';
import { threadCounts } from '../../supervisor/mailReads';
import { newestPerThread } from '../../routes/Mail';

function mail(over: Partial<SupervisorMailItem>): SupervisorMailItem {
  return {
    id: 'm',
    from: 'inbox.planner',
    to: 'human',
    subject: '[결정] 문구',
    body: 'body',
    created_at: '2026-12-18T06:00:00Z',
    read: true,
    thread_id: 't1',
    ...over,
  } as SupervisorMailItem;
}

afterEach(cleanup);

/** The conversation's own rows (not the image lists inside opened mail). */
function rows(): HTMLElement[] {
  const list = screen.getByRole('list', { name: MAIL.threadHistory });
  return [...list.querySelectorAll<HTMLElement>(':scope > li')];
}

const unreadForHuman = (m: SupervisorMailItem) => !m.read && m.to === 'human';

const thread = [
  mail({ id: 'a', body: '두 안이 있습니다.\nA안 · B안', created_at: '2026-12-18T06:00:00Z' }),
  mail({ id: 'b', from: 'human', to: 'inbox.planner', subject: 'Re: [결정] 문구', body: 'B안으로', created_at: '2026-12-18T06:01:00Z', read: false }),
  mail({ id: 'c', body: '모바일 확인이 필요합니다', created_at: '2026-12-18T06:02:00Z', read: false }),
  mail({ id: 'd', from: 'human', to: 'inbox.planner', body: '네', created_at: '2026-12-18T06:03:00Z' }),
  mail({
    id: 'e',
    subject: 'Re: Re: [결정] 문구',
    body: '초안 붙입니다\n\n첨부: /city/.pc/mail-attachments/draft.png',
    created_at: '2026-12-18T06:04:00Z',
  }),
];

describe('ThreadConversation', () => {
  it('opens the newest mail and the mail still unread for the viewer; others fold', () => {
    expect([...defaultExpandedIds(thread, unreadForHuman)].sort()).toEqual(['c', 'e']);
    // An unread mail to someone else (the agent has not read the human's reply) stays folded.
    expect(defaultExpandedIds(thread, unreadForHuman).has('b')).toBe(false);
  });

  it('renders newest first; a folded mail is one line with sender, first line and time', () => {
    render(<ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />);
    const items = rows();
    // The latest answer sits on top; the history runs down below it, newest to oldest.
    expect(items.map((li) => li.getAttribute('data-mail-id'))).toEqual(['e', 'd', 'c', 'b', 'a']);
    const folded = within(items[4]!).getByRole('button', { expanded: false });
    expect(folded.textContent).toContain('두 안이 있습니다.');
    expect(folded.textContent).not.toContain('A안 · B안');
    // A reply's "Re:" subject is not repeated inside the conversation.
    expect(within(items[0]!).queryByText('Re: Re: [결정] 문구')).toBeNull();
  });

  it('does not stamp the agent-content warning on every opened mail (ca-607ni6)', () => {
    render(<ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />);
    // c and e are open; neither carries the daily-repeated warning badge.
    expect(screen.getByText('모바일 확인이 필요합니다')).toBeTruthy();
    expect(screen.queryByText(PROMPT_INJECTION_NOTICE)).toBeNull();
  });

  it('shows attachment images inside an opened mail and counts them on a folded line', () => {
    render(<ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />);
    const items = rows();
    // e is the newest (top row): open, image shown.
    expect(within(items[0]!).getByRole('list', { name: MAIL_ATTACH.inMail })).toBeTruthy();
    // Fold it: the line says there is one image.
    fireEvent.click(within(items[0]!).getByRole('button', { expanded: true }));
    expect(within(items[0]!).getByText(MAIL.imageCount(1))).toBeTruthy();
    expect(within(items[0]!).queryByRole('list', { name: MAIL_ATTACH.inMail })).toBeNull();
  });

  it('puts attachment images above the body text in an opened mail', () => {
    render(<ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />);
    const items = rows();
    const images = within(items[0]!).getByRole('list', { name: MAIL_ATTACH.inMail });
    const text = within(items[0]!).getByText('초안 붙입니다');
    // The image list comes first in document order, the text after it.
    expect(images.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('expands and collapses everything with one button', () => {
    render(<ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />);
    const list = screen.getByRole('list', { name: MAIL.threadHistory });
    fireEvent.click(screen.getByRole('button', { name: MAIL.expandAll }));
    expect(within(list).getAllByRole('button', { expanded: true })).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: MAIL.collapseAll }));
    expect(within(list).getAllByRole('button', { expanded: false })).toHaveLength(5);
  });

  it('folds report history including new mail without undoing manual changes', () => {
    const view = (messages: SupervisorMailItem[]) => (
      <ThreadConversation messages={messages} isUnreadForViewer={unreadForHuman} startFolded />
    );
    const { rerender } = render(view([thread[0]!]));
    const toggle = (expanded: boolean) =>
      fireEvent.click(within(rows()[0]!).getByRole('button', { expanded }));
    toggle(false);
    toggle(true);
    toggle(false);
    rerender(view(thread));
    for (const row of rows().slice(0, -1)) {
      expect(within(row).getByRole('button', { expanded: false })).toBeTruthy();
    }
    expect(within(rows().at(-1)!).getByRole('button', { expanded: true })).toBeTruthy();
  });

  it('opens a mail that arrives while the thread is open', () => {
    const { rerender } = render(
      <ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />,
    );
    const next = [...thread, mail({ id: 'f', body: '승인해 주세요', created_at: '2026-12-18T06:05:00Z' })];
    rerender(<ThreadConversation messages={next} isUnreadForViewer={unreadForHuman} />);
    const items = rows();
    // The new mail lands on top, open.
    expect(items[0]!.getAttribute('data-mail-id')).toBe('f');
    expect(within(items[0]!).getByRole('button', { expanded: true })).toBeTruthy();
  });

  // 훈기님 요청 ca-8dxly: 「다시 알림 —」은 최신·안 읽음이어도 접힌 한 줄로 시작한다.
  const remind = (id: string, at: string, over: Partial<SupervisorMailItem> = {}) =>
    mail({
      id,
      from: 'controller',
      subject: '다시 알림 — [결정] 문구',
      body: '다시 알림: 아직 답을 기다리고 있습니다',
      created_at: at,
      read: false,
      ...over,
    });
  const withReminders = [
    mail({ id: 'q', from: 'controller', body: '정할 것: A·B', created_at: '2026-12-18T06:00:00Z', read: false }),
    remind('r1', '2026-12-18T07:00:00Z'),
    remind('r2', '2026-12-18T08:00:00Z'),
  ];

  it('tells a controller reminder apart from replies to it', () => {
    expect(isReminderMail(withReminders[1]!)).toBe(true);
    expect(isReminderMail(withReminders[0]!)).toBe(false);
    // The human's reply to a reminder and an agent's answer keep the 「Re: 다시 알림」 subject but are real mail.
    expect(isReminderMail(mail({ from: 'human', subject: 'Re: 다시 알림 — [결정] 문구' }))).toBe(false);
    expect(isReminderMail(mail({ from: 'inbox.planner', subject: 'Re: 다시 알림 — [결정] 문구' }))).toBe(false);
  });

  it('folds reminders even when newest or unread, and opens the newest real mail', () => {
    expect([...defaultExpandedIds(withReminders, unreadForHuman)]).toEqual(['q']);
    render(<ThreadConversation messages={withReminders} isUnreadForViewer={unreadForHuman} />);
    const items = rows();
    expect(items.map((li) => li.getAttribute('data-mail-id'))).toEqual(['r2', 'r1', 'q']);
    expect(within(items[0]!).getByRole('button', { expanded: false })).toBeTruthy();
    expect(within(items[1]!).getByRole('button', { expanded: false })).toBeTruthy();
    expect(within(items[2]!).getByRole('button', { expanded: true })).toBeTruthy();
  });

  it('opens the newest reminder when the thread has only reminders', () => {
    const only = [remind('r1', '2026-12-18T07:00:00Z'), remind('r2', '2026-12-18T08:00:00Z')];
    expect([...defaultExpandedIds(only, unreadForHuman)]).toEqual(['r2']);
  });

  it('a reminder that arrives while the thread is open stays folded', () => {
    const { rerender } = render(
      <ThreadConversation messages={withReminders} isUnreadForViewer={unreadForHuman} />,
    );
    rerender(
      <ThreadConversation
        messages={[...withReminders, remind('r3', '2026-12-18T09:00:00Z')]}
        isUnreadForViewer={unreadForHuman}
      />,
    );
    const items = rows();
    expect(items[0]!.getAttribute('data-mail-id')).toBe('r3');
    expect(within(items[0]!).getByRole('button', { expanded: false })).toBeTruthy();
  });

  it('puts the reply box right under the newest mail, above the earlier mail', () => {
    render(
      <ThreadConversation
        messages={thread}
        isUnreadForViewer={unreadForHuman}
        replySlot={<textarea aria-label="답장 본문" />}
      />,
    );
    const list = screen.getByRole('list', { name: MAIL.threadHistory });
    const order = [...list.querySelectorAll<HTMLElement>(':scope > li')].map(
      (li) => li.getAttribute('data-mail-id') ?? li.getAttribute('aria-label') ?? li.textContent,
    );
    // 답장 칸 바로 밑에 이전 메일 — 「이전 이력 · N통」 머리 줄 없이 얇은 줄로만 나눈다(2026-12-21 훈기님 · ca-01zasd).
    expect(order).toEqual(['e', MAIL.replySlot, 'd', 'c', 'b', 'a']);
    expect(list.querySelector('[data-earlier-heading]')).toBeNull();
    expect(screen.queryByRole('heading', { name: /이전 이력/ })).toBeNull();
    expect(list.textContent).not.toContain('이전 이력');
  });

  it('「답장」 on an opened mail puts the cursor in the reply box', () => {
    render(
      <ThreadConversation
        messages={thread}
        isUnreadForViewer={unreadForHuman}
        replySlot={<textarea aria-label="답장 본문" />}
      />,
    );
    const top = rows()[0]!;
    fireEvent.click(within(top).getByRole('button', { name: /메일에 답장 쓰기$/ }));
    expect(document.activeElement).toBe(screen.getByLabelText('답장 본문'));
  });

  it('shows every mail however long the thread is — no 「N more」 bundle', () => {
    const long = Array.from({ length: 12 }, (_, i) =>
      mail({ id: `m${i}`, body: `메일 ${i}`, created_at: `2026-12-18T06:${String(i).padStart(2, '0')}:00Z` }),
    );
    render(<ThreadConversation messages={long} isUnreadForViewer={() => false} />);
    expect(rows()).toHaveLength(12);
    expect(rows()[0]!.getAttribute('data-mail-id')).toBe('m11');
    expect(rows()[11]!.getAttribute('data-mail-id')).toBe('m0');
  });

  it('every mail starts with a round initial badge: big when open, small when folded', () => {
    render(<ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} />);
    const items = rows();
    // e (open, from the planner) and d (folded, from 나).
    const open = items[0]!.querySelector('[data-mail-avatar]')!;
    expect(open.className).toContain('w-9');
    const folded = items[1]!.querySelector('[data-mail-avatar]')!;
    expect(folded.className).toContain('w-6');
    expect(folded.getAttribute('data-mail-avatar')).toBe('me');
    expect(folded.textContent).toBe('나');
    expect(mailInitial('mayor')).toBe('M');
    expect(mailInitial('inbox.mayor')).toBe('M');
    expect(mailInitial('inbox__planner-ca-wisp-3y0pok')).toBe('P');
  });

  it('opens the thread in a big window and closes it with Escape without closing the panel', () => {
    const panelEscape = vi.fn();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') panelEscape();
    };
    window.addEventListener('keydown', onKey);
    try {
      render(
        <ThreadConversation messages={thread} isUnreadForViewer={unreadForHuman} title="[결정] 문구" />,
      );
      fireEvent.click(screen.getByRole('button', { name: MAIL.bigViewAria }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('[결정] 문구')).toBeTruthy();
      expect(within(dialog).getByRole('list', { name: MAIL.threadHistory })).toBeTruthy();
      expect(within(dialog).getByRole('button', { name: MAIL.expandAll })).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(panelEscape).not.toHaveBeenCalled();
      // Back inline, and 「접기 ×」 closes it too.
      fireEvent.click(screen.getByRole('button', { name: MAIL.bigViewAria }));
      fireEvent.click(screen.getByRole('button', { name: MAIL.bigViewCloseAria }));
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      window.removeEventListener('keydown', onKey);
    }
  });

  it('a single mail has no fold control', () => {
    render(<ThreadConversation messages={[thread[0]!]} isUnreadForViewer={unreadForHuman} />);
    expect(screen.queryByRole('button', { name: MAIL.expandAll })).toBeNull();
    expect(screen.queryByRole('button', { expanded: true })).toBeNull();
    expect(screen.getByText(/A안 · B안/)).toBeTruthy();
  });
});

describe('thread helpers', () => {
  it('strips reply prefixes for the subject comparison', () => {
    expect(threadSubjectKey('Re: RE: 답장: [결정] 문구')).toBe('[결정] 문구');
  });

  it('first line drops attachment lines and blank lines', () => {
    expect(firstLine('\n\n첫 줄\n둘째 줄')).toBe('첫 줄');
    expect(firstLine('첨부: /x/.pc/mail-attachments/a.png')).toBe('');
  });

  it('the list keeps the newest mail per thread and counts the thread', () => {
    const rows = newestPerThread([thread[0]!, thread[2]!, mail({ id: 'solo', thread_id: '' })]);
    expect(rows.map((r) => r.id).sort()).toEqual(['c', 'solo']);
    const counts = threadCounts([...thread, mail({ id: 'solo', thread_id: '' })]);
    expect(counts.t1).toBe(5);
    expect(counts['mail:solo']).toBe(1);
  });
});
