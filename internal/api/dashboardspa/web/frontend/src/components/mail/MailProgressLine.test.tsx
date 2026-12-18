import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { MailProgressLine, MailProgressView } from './MailProgressLine';

afterEach(cleanup);

describe('MailProgressView', () => {
  it('shows the 7 lanes with state, round count and note, and opens the request in the cards tab', () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <MailProgressView
          progress={{
            requestId: 'ca-kb3h',
            dots: [
              { name: '접수', state: 'done' },
              { name: '조사', state: 'skip' },
              { name: '기획', state: 'skip' },
              { name: '구현', state: 'done' },
              { name: '검증·리뷰', state: 'done', rounds: 2, note: '2회차 통과' },
              { name: '반영', state: 'now' },
              { name: '정리', state: 'todo' },
            ],
          }}
        />
      </MemoryRouter>,
    );
    const link = screen.getByTestId('mail-progress');
    expect(link.getAttribute('href')).toBe('/beads?bead=ca-kb3h');
    expect(link.textContent).toContain('진행 단계');
    const states = [...link.querySelectorAll('[data-progress-state]')].map((el) =>
      el.getAttribute('data-progress-state'),
    );
    expect(states).toEqual(['done', 'skip', 'skip', 'done', 'done', 'now', 'todo']);
    expect(screen.getByLabelText('검증·리뷰 지남 · 2회차 통과').textContent).toContain('2');
    expect(screen.getByLabelText('반영 지금')).toBeTruthy();
  });
});

describe('MailProgressLine', () => {
  it('renders nothing for a mail without a card id (and reads nothing)', () => {
    const { container } = render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <MailProgressLine message={{ id: 'ca-wisp-1', subject: '안녕', body: '본문' }} />
      </MemoryRouter>,
    );
    expect(container.innerHTML).toBe('');
  });
});
