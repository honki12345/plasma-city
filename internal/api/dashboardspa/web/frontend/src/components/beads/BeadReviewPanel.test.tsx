import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { api } from '../../api/client';
import type * as ApiClientModule from '../../api/client';
import { reviewSupervisorGate } from '../../supervisor/beadWrites';
import type { SupervisorBead } from '../../supervisor/beadReads';
import { BeadReviewPanel, isHumanGate } from './BeadReviewPanel';

vi.mock('../../api/client', async (importOriginal) => {
  const actual: typeof ApiClientModule = await importOriginal();
  return { ...actual, api: { ...actual.api, beadEvidence: vi.fn() } };
});
vi.mock('../../supervisor/beadWrites', () => ({ reviewSupervisorGate: vi.fn() }));
vi.mock('../../supervisor/client', () => ({
  supervisorApi: () => ({ beadComments: vi.fn().mockResolvedValue({ comments: [] }) }),
}));
vi.mock('../../api/cityBase', () => ({ getActiveCity: () => 'c' }));

const mockEvidence = api.beadEvidence as unknown as Mock;
const mockReview = reviewSupervisorGate as unknown as Mock;

function bead(overrides: Partial<SupervisorBead> & Record<string, unknown>): SupervisorBead {
  return {
    id: 'ci-1',
    title: 'Gate: human dev-merge-approval',
    status: 'open',
    issue_type: 'gate',
    created_at: '2026-12-16T00:00:00Z',
    ...overrides,
  } as SupervisorBead;
}

beforeEach(() => {
  mockEvidence.mockResolvedValue({
    bead: 'ci-1',
    items: [
      {
        id: 'a',
        name: 'report.md',
        kind: 'report',
        source: 'card-folder',
        bead: 'ci-1',
        size: 5,
        url: '/r',
        text: '전체통과',
      },
      {
        id: 'b',
        name: 'before.png',
        kind: 'image',
        source: 'card-folder',
        bead: 'ci-1',
        size: 5,
        url: '/b',
      },
      {
        id: 'c',
        name: 'click.mp4',
        kind: 'video',
        source: 'card-value',
        bead: 'ci-1',
        size: 5,
        url: '/v',
      },
    ],
  });
  mockReview.mockResolvedValue({ status: 'changes_requested', gate: 'ci-1', fix_bead: 'ci-fix' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('BeadReviewPanel', () => {
  it('recognizes human gates by await_type or legacy title', () => {
    expect(isHumanGate(bead({ await_type: 'human' }))).toBe(true);
    expect(isHumanGate(bead({ await_type: 'timer' }))).toBe(false);
    expect(isHumanGate(bead({}))).toBe(true);
    expect(isHumanGate(bead({ issue_type: 'task' }))).toBe(false);
  });

  it('shows the report, media, and PR link', async () => {
    render(
      <BeadReviewPanel
        bead={bead({ issue_type: 'task', external_ref: 'https://github.com/o/r/pull/7' })}
      />,
    );
    expect(await screen.findByText('전체통과')).toBeTruthy();
    expect(screen.getByAltText('before.png')).toBeTruthy();
    expect(document.querySelector('video')?.getAttribute('src')).toBe('/v');
    const link = screen.getByRole('link', { name: 'o/r #7' });
    expect(link.getAttribute('href')).toBe('https://github.com/o/r/pull/7');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.queryByRole('button', { name: '승인' })).toBeNull();
  });

  it('refuses a non-http external_ref as a link', async () => {
    render(
      <BeadReviewPanel bead={bead({ issue_type: 'task', external_ref: 'javascript:alert(1)' })} />,
    );
    await screen.findByText('전체통과');
    expect(screen.queryByRole('link', { name: /javascript/ })).toBeNull();
  });

  it('sends a change request with the typed reason', async () => {
    render(<BeadReviewPanel bead={bead({ await_type: 'human' })} />);
    fireEvent.click(await screen.findByRole('button', { name: '수정 요청' }));
    const send = screen.getByRole('button', { name: '수정 요청 보내기' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '문구가 다름' } });
    fireEvent.click(send);
    await waitFor(() =>
      expect(mockReview).toHaveBeenCalledWith(
        'ci-1',
        expect.objectContaining({ decision: 'request_changes', reason: '문구가 다름' }),
      ),
    );
    expect(await screen.findByText(/ci-fix 단계로 돌려보냈습니다/)).toBeTruthy();
  });

  it('approves a human gate', async () => {
    mockReview.mockResolvedValue({ status: 'approved', gate: 'ci-1' });
    render(<BeadReviewPanel bead={bead({ await_type: 'human' })} />);
    fireEvent.click(await screen.findByRole('button', { name: '승인' }));
    await waitFor(() =>
      expect(mockReview).toHaveBeenCalledWith(
        'ci-1',
        expect.objectContaining({ decision: 'approve' }),
      ),
    );
  });
});
