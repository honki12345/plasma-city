import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SupervisorMailItem } from '../../supervisor/mailReads';
import { MAIL_ATTACH } from '../../lib/ko/mail';
import { ThreadMessage } from './ThreadMessage';

// 훈기님 요청 ca-c5b2o(A안): 메일 첨부 미리보기를 누르면 새 탭이 아니라 같은 화면 위 크게 보기 창이 바로 열린다.

function mail(body: string): SupervisorMailItem {
  return {
    id: 'ca-m1',
    from: 'inbox.planner',
    to: 'human',
    subject: '[결정] 시안',
    body,
    created_at: '2026-12-18T06:00:00Z',
    read: true,
    thread_id: 't1',
  } as SupervisorMailItem;
}

const twoImages = mail(
  '시안 두 장입니다\n\n첨부: /city/.pc/mail-attachments/a.png\n첨부: /city/.pc/mail-attachments/b.png',
);

afterEach(cleanup);

function viewer(): HTMLElement {
  return screen.getByRole('dialog', { name: /a\.png|b\.png/ });
}

describe('mail attachment viewer', () => {
  it('opens on a plain click of the preview instead of a new tab', () => {
    render(<ThreadMessage message={twoImages} />);
    const thumb = screen.getByRole('link', { name: MAIL_ATTACH.openViewer('a.png') });
    const notPrevented = fireEvent.click(thumb);
    expect(notPrevented).toBe(false); // 새 탭으로 가는 기본 동작을 막음
    const dialog = viewer();
    expect(within(dialog).getByRole('img', { name: 'a.png' })).toBeTruthy();
    expect(within(dialog).getByText(MAIL_ATTACH.viewerPosition(1, 2))).toBeTruthy();
    // 위쪽 띠의 「새 탭에서 원본 열기」는 원본 주소로 간다.
    const original = within(dialog).getByRole('link', { name: MAIL_ATTACH.openOriginal });
    expect(original.getAttribute('target')).toBe('_blank');
    expect(original.getAttribute('href')).toContain('a.png');
    // 미리보기 크기(메일 안 240px)는 그대로.
    expect(within(thumb).getByRole('img').className).toContain('max-h-60');
  });

  it('keeps cmd/ctrl-click opening the original in a new tab', () => {
    render(<ThreadMessage message={twoImages} />);
    const thumb = screen.getByRole('link', { name: MAIL_ATTACH.openViewer('a.png') });
    expect(fireEvent.click(thumb, { metaKey: true })).toBe(true);
    expect(fireEvent.click(thumb, { ctrlKey: true })).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('fits the image to the window width without enlarging it and scrolls vertically', () => {
    render(<ThreadMessage message={twoImages} />);
    fireEvent.click(screen.getByRole('link', { name: MAIL_ATTACH.openViewer('a.png') }));
    const img = within(viewer()).getByRole('img', { name: 'a.png' });
    // 폭에 맞춤(max-w-full) · 원본보다 키우지 않음(w-full 없음) · 높이 제한 없음(세로로 굴림).
    expect(img.className).toContain('max-w-full');
    expect(img.className.split(/\s+/)).not.toContain('w-full');
    expect(img.className).not.toContain('max-h-');
    expect(screen.getByTestId('mail-image-viewer-scroll').className).toContain('overflow-y-auto');
  });

  it('moves between images with ← → keys and buttons, stopping at the ends', () => {
    render(<ThreadMessage message={twoImages} />);
    fireEvent.click(screen.getByRole('link', { name: MAIL_ATTACH.openViewer('a.png') }));
    const prev = screen.getByRole('button', { name: MAIL_ATTACH.viewerPrev }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(within(viewer()).getByRole('img', { name: 'b.png' })).toBeTruthy();
    expect(within(viewer()).getByText(MAIL_ATTACH.viewerPosition(2, 2))).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' }); // 끝에서는 그대로
    expect(within(viewer()).getByRole('img', { name: 'b.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: MAIL_ATTACH.viewerPrev }));
    expect(within(viewer()).getByRole('img', { name: 'a.png' })).toBeTruthy();
  });

  it('closes on Esc without letting the key reach the page behind', () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind, true);
    try {
      render(<ThreadMessage message={twoImages} />);
      fireEvent.click(screen.getByRole('link', { name: MAIL_ATTACH.openViewer('a.png') }));
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      // 「크게 보기」 메일 창의 Esc(document 잡기 단계)는 받지 않는다 — 사진 창만 닫힌다.
      expect(behind).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', behind, true);
    }
  });

  it('closes on a click outside the image and with the close button, not on the image', () => {
    render(<ThreadMessage message={twoImages} />);
    const thumb = screen.getByRole('link', { name: MAIL_ATTACH.openViewer('b.png') });
    fireEvent.click(thumb);
    fireEvent.click(within(viewer()).getByRole('img', { name: 'b.png' }));
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.click(screen.getByTestId('mail-image-viewer-scroll'));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(thumb);
    fireEvent.click(screen.getByRole('button', { name: MAIL_ATTACH.viewerCloseAria }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows no position or arrows for a single image', () => {
    render(<ThreadMessage message={mail('한 장\n\n첨부: /city/.pc/mail-attachments/a.png')} />);
    fireEvent.click(screen.getByRole('link', { name: MAIL_ATTACH.openViewer('a.png') }));
    expect(screen.queryByRole('button', { name: MAIL_ATTACH.viewerNext })).toBeNull();
    expect(screen.queryByText(MAIL_ATTACH.viewerPosition(1, 1))).toBeNull();
  });
});
