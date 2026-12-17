import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRAME } from '../lib/ko/frame';
import { WorkflowRulesPage } from './WorkflowRules';

// The workflow & rules screen follows bead changes through the App-level
// run-summary subscription (no stream of its own): a new run-summary source
// re-reads the cards, and while that stream is open the 5s poll steps back.

const mocks = vi.hoisted(() => ({
  workflowRules: vi.fn(),
  runSummary: { current: null as unknown },
}));

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({ workflowRules: mocks.workflowRules }),
}));
vi.mock('../runs/runSummarySubscription', () => ({
  useOptionalRunSummary: () => mocks.runSummary.current,
}));

function summary(gen: number, sseState: 'open' | 'closed' = 'open') {
  return { source: { gen }, sseState };
}

beforeEach(() => {
  mocks.workflowRules.mockReset().mockResolvedValue({
    formulas: [{ name: 'inbox-card', steps: [], cards: [] }],
  });
  mocks.runSummary.current = summary(1);
});
afterEach(() => cleanup());

describe('WorkflowRulesPage live', () => {
  it('re-reads when the shared run summary moves, and says it is live', async () => {
    const { rerender } = render(<WorkflowRulesPage />);
    await screen.findByText(/inbox-card · 진행 중 카드 0장 · 바뀌면 바로 반영/);
    expect(screen.getByText(FRAME.sseLive)).toBeTruthy();
    expect(mocks.workflowRules).toHaveBeenCalledTimes(1);

    mocks.runSummary.current = summary(2);
    rerender(<WorkflowRulesPage />);
    await waitFor(() => expect(mocks.workflowRules).toHaveBeenCalledTimes(2));
  });

  it('keeps the 5s wording when no live stream is there', async () => {
    mocks.runSummary.current = null;
    render(<WorkflowRulesPage />);
    await screen.findByText(/5초마다 새로 읽음/);
    expect(screen.getByText(FRAME.sseOffline)).toBeTruthy();
  });
});
