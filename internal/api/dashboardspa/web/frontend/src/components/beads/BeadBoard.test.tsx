import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BeadStatus } from 'gas-city-dashboard-shared';
import type { SupervisorBead } from '../../supervisor/beadReads';
import { buildBeadGraph } from '../../lib/beadGraph';
import { assertAtMostOneMark } from '../../test/assertions/oneMarkRule';
import { BEADS } from '../../lib/ko/beads';
import { BeadBoard } from './BeadBoard';

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockClear();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  });
});

afterEach(() => cleanup());

function bead(id: string, status: BeadStatus, extra: Partial<SupervisorBead> = {}): SupervisorBead {
  return {
    id,
    title: `bead ${id}`,
    status,
    issue_type: 'task',
    created_at: '2026-05-01T00:00:00Z',
    ...extra,
  };
}

function renderBoard(
  beads: SupervisorBead[],
  selectedId: string | null = null,
  onSelect = vi.fn(),
) {
  const graph = buildBeadGraph(beads);
  const result = render(
    <BeadBoard columns={graph.columns} selectedId={selectedId} onSelect={onSelect} />,
  );
  return { ...result, onSelect };
}

describe('BeadBoard', () => {
  it('renders every status column as a labelled section', () => {
    renderBoard([bead('A', 'open')]);
    for (const label of Object.values(BEADS.columns)) {
      expect(screen.getByRole('region', { name: label })).toBeTruthy();
    }
  });

  it('places a bead under the column its status maps to', () => {
    renderBoard([
      bead('A', 'in_progress', { title: 'live one' }),
      bead('Z', 'closed', { title: 'finished one' }),
    ]);
    const inProgress = screen.getByRole('region', { name: BEADS.columns.in_progress });
    expect(within(inProgress).getByText('live one')).toBeTruthy();
    const done = screen.getByRole('region', { name: BEADS.columns.done });
    expect(within(done).getByText('finished one')).toBeTruthy();
  });

  it('calls onSelect when a bead is clicked', () => {
    const { onSelect } = renderBoard([bead('A', 'open', { title: 'pick me' })]);
    fireEvent.click(screen.getByText('pick me'));
    expect(onSelect).toHaveBeenCalledWith('A');
  });

  it('annotates a row with its dependency neighbourhood (full tree lives in the modal)', () => {
    // B needs A: B carries a `needs 1` annotation; A (downstream) carries
    // `blocks 1`. The navigable tree itself moved to BeadDependencies — see
    // BeadDependencies.test — so the row only summarises the counts.
    renderBoard([bead('A', 'closed'), bead('B', 'open', { needs: ['A'] })]);
    expect(screen.getByText(BEADS.needsCount(1))).toBeTruthy();
    expect(screen.getByText(BEADS.blocksCount(1))).toBeTruthy();
  });

  it('scrolls the selected bead row into view on initial deep-link selection', () => {
    renderBoard([bead('A', 'open', { title: 'deep linked bead' })], 'A');

    expect(screen.getByTitle(BEADS.selectTitle('A')).getAttribute('aria-pressed')).toBe('true');
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'center',
      inline: 'nearest',
    });
  });

  it('keeps dependency neighbourhoods row-scoped while the selected row remains clickable', () => {
    const onSelect = vi.fn();
    // A is closed (done column); B needs A so B is ready (ready column). The
    // board row carries only the compact neighbourhood summary; the full
    // navigable dependency tree lives in the bead detail modal.
    renderBoard([bead('A', 'closed'), bead('B', 'open', { needs: ['A'] })], 'B', onSelect);
    const ready = screen.getByRole('region', { name: BEADS.columns.ready });
    expect(within(ready).getByText(BEADS.needsCount(1))).toBeTruthy();
    expect(within(ready).queryByTitle(BEADS.selectTitle('A'))).toBeNull();
    fireEvent.click(within(ready).getByTitle(BEADS.selectTitle('B')));
    expect(onSelect).toHaveBeenCalledWith('B');
  });

  it('marks upstream edges outside the fetched list quietly, not as a warning', () => {
    // Deps outside the fetched list are usually closed cards (the board reads
    // open work by default) — a count in the faint tone, not "not found".
    renderBoard([bead('B', 'open', { needs: ['GHOST', 'GONE'] })], 'B');
    expect(screen.queryByTitle(BEADS.selectTitle('GHOST'))).toBeNull();
    const mark = screen.getByText(BEADS.outsideListCount(2));
    expect(mark.className).toContain('text-fg-faint');
    expect(mark.className).not.toContain('text-warn');
    expect(mark.getAttribute('title')).toBe(BEADS.outsideListTitle);
    expect(screen.queryByText(BEADS.unresolved)).toBeNull();
  });

  it('keeps the board to at most one maroon mark (the blocked count)', () => {
    const { container } = renderBoard([
      bead('A', 'blocked'),
      bead('B', 'in_progress'),
      bead('C', 'open'),
    ]);
    assertAtMostOneMark(container);
  });

  it('does not carry status in colour alone — every column is a named heading', () => {
    // Greyscale Test: the status of a bead is readable from the column
    // heading it sits under, not from a per-row colour.
    renderBoard([bead('A', 'blocked', { title: 'stuck one' })]);
    const blocked = screen.getByRole('region', { name: BEADS.columns.blocked });
    expect(within(blocked).getByText('stuck one')).toBeTruthy();
  });
});
