import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '../../attention/compose';
import { composeAttention } from '../../attention/compose';
import { createAttentionContributors } from '../../attention/registry';
import type { Bead } from 'gas-city-dashboard-shared/pc-supervisor';
import { BEADS } from '../../lib/ko/beads';
import { BeadAttentionPanel, beadIdFromHref } from './BeadAttentionPanel';

afterEach(() => cleanup());

function attentionItem(
  overrides: Partial<AttentionItem> & Pick<AttentionItem, 'id'>,
): AttentionItem {
  return {
    domain: 'beads',
    severity: 'attention',
    title: 'Bead',
    ...overrides,
  };
}

function bead(overrides: Partial<Bead>): Bead {
  return {
    created_at: '2026-06-01T11:00:00.000Z',
    id: 'B-0',
    issue_type: 'task',
    status: 'open',
    title: 'Bead',
    ...overrides,
  };
}

describe('beadIdFromHref', () => {
  it('extracts the bead id from a /beads?bead=… href', () => {
    expect(beadIdFromHref('/beads?bead=B-1')).toBe('B-1');
  });
  it('returns null for an href with no bead param', () => {
    expect(beadIdFromHref('/beads')).toBeNull();
    expect(beadIdFromHref(undefined)).toBeNull();
  });
});

describe('BeadAttentionPanel (plasmacity-dashboard-2j8e.3)', () => {
  const noop = () => undefined;

  it('opens each item and never offers an operator Claim (plasmacity-dashboard-2j8e.8)', () => {
    const onOpen = vi.fn();
    render(
      <BeadAttentionPanel
        items={[
          attentionItem({
            id: 'beads:B-ready:ready-unclaimed',
            severity: 'watch',
            title: 'B-ready unclaimed',
            href: '/beads?bead=B-ready',
          }),
          attentionItem({
            id: 'beads:B-esc:escalated',
            title: 'B-esc escalated',
            href: '/beads?bead=B-esc',
          }),
        ]}
        onOpen={onOpen}
      />,
    );

    expect(screen.getByText(BEADS.needsYou).textContent).toContain('(2)');
    // The operator cannot be a bead assignee, so no row offers Claim — only Open.
    expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull();

    const readyRow = screen.getByText('B-ready unclaimed').closest('li') as HTMLElement;
    within(readyRow).getByRole('button', { name: BEADS.open }).click();
    expect(onOpen).toHaveBeenCalledWith('B-ready');

    const escRow = screen.getByText('B-esc escalated').closest('li') as HTMLElement;
    within(escRow).getByRole('button', { name: BEADS.open }).click();
    expect(onOpen).toHaveBeenCalledWith('B-esc');
  });

  it('lays items out as small cells, up to four per row, narrowing on small screens (ca-fos90j B안)', () => {
    render(
      <BeadAttentionPanel
        items={[
          attentionItem({ id: 'beads:B-1:x', title: 'B-1', href: '/beads?bead=B-1' }),
          attentionItem({ id: 'beads:B-2:x', title: 'B-2', href: '/beads?bead=B-2' }),
        ]}
        onOpen={noop}
      />,
    );
    const list = screen.getByRole('list');
    expect(list.className).toContain('grid');
    expect(list.className).toContain('grid-cols-1');
    expect(list.className).toContain('sm:grid-cols-2');
    expect(list.className).toContain('lg:grid-cols-3');
    expect(list.className).toContain('xl:grid-cols-4');
    const cells = screen.getAllByTestId('bead-attention-cell');
    expect(cells).toHaveLength(2);
    for (const cell of cells) expect(cell.className).toContain('border');
  });

  it('opens the bead once from anywhere in the cell or from 「열기」 (ca-fos90j)', () => {
    const onOpen = vi.fn();
    render(
      <BeadAttentionPanel
        items={[
          attentionItem({
            id: 'beads:B-1:x',
            title: 'B-1 title',
            summary: 'a long summary that should be truncated to one line',
            href: '/beads?bead=B-1',
          }),
        ]}
        onOpen={onOpen}
      />,
    );
    const summary = screen.getByText('a long summary that should be truncated to one line');
    expect(summary.className).toContain('truncate');
    expect(summary.getAttribute('title')).toBe(
      'a long summary that should be truncated to one line',
    );

    summary.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith('B-1');

    screen.getByRole('button', { name: BEADS.open }).click();
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('renders nothing when there are no badge-counting items', () => {
    const { container } = render(<BeadAttentionPanel items={[]} onOpen={noop} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders exactly the nav-badge count — page and badge read the same model', () => {
    // Build the real composed model the nav badge reads, then assert the panel
    // renders one row per badge-counted item (attention + watch).
    const model = composeAttention(
      createAttentionContributors({
        beads: {
          decisionLabel: 'needs/stephanie',
          nowMs: Date.parse('2026-06-07T12:00:00.000Z'),
          items: [
            bead({ id: 'B-ready', status: 'open', created_at: '2026-06-04T11:00:00.000Z' }),
            // plain dependency-blocked — excluded from both badge and page.
            bead({ id: 'B-dep', status: 'blocked' }),
          ],
          escalations: [bead({ id: 'B-esc', status: 'blocked', labels: ['pc:escalation'] })],
          // mayor-decision items count toward the badge too — they must also
          // render in the panel, so the parity holds across every source.
          decisions: [bead({ id: 'B-dec', title: 'Decide: X', labels: ['needs/stephanie'] })],
        },
      }),
    );
    const summary = model.byDomain.beads;
    const navTotal = summary.attention + summary.watch;
    expect(navTotal).toBe(3);

    render(<BeadAttentionPanel items={summary.items} onOpen={noop} />);

    expect(screen.getByText(BEADS.needsYou).textContent).toContain(`(${navTotal})`);
    expect(screen.getAllByRole('button', { name: BEADS.open })).toHaveLength(navTotal);
  });
});
