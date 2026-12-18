import { describe, expect, it } from 'vitest';
import type { SupervisorBead } from '../supervisor/beadReads';
import { groupBeads, layoutGroup, mergeBeads } from './beadGroups';

function bead(
  id: string,
  extra: Partial<SupervisorBead> & { deps?: Array<[string, string]> } = {},
): SupervisorBead {
  const { deps, ...rest } = extra;
  return {
    id,
    title: `bead ${id}`,
    status: 'open',
    issue_type: 'task',
    created_at: '2026-12-01T00:00:00Z',
    ...(deps
      ? {
          dependencies: deps.map(([type, on]) => ({
            issue_id: id,
            depends_on_id: on,
            type,
          })),
        }
      : {}),
    ...rest,
  };
}

// A trimmed copy of a real inbox-card workflow (ca-2dp3g): steps track the
// root, steps block each other, the root tracks its finalize bead, and the
// request card names the workflow via inbox.workflow.
function workflow(): SupervisorBead[] {
  const step = (id: string, deps: Array<[string, string]>, status = 'open') =>
    bead(id, {
      status,
      deps: [['tracks', 'wf'], ...deps],
      metadata: { 'pc.root_bead_id': 'wf' },
    });
  return [
    bead('wf', {
      title: 'inbox-card',
      status: 'in_progress',
      deps: [['tracks', 'fin']],
      metadata: { 'pc.kind': 'workflow' },
    }),
    step('intake', [], 'closed'),
    step('plan', [['blocks', 'intake']], 'closed'),
    step('impl', [['blocks', 'plan']], 'in_progress'),
    step('verify', [['blocks', 'impl']]),
    step('fin', [['blocks', 'verify']]),
    bead('req', {
      title: '카드 탭에 비즈 그래프를 보이게',
      status: 'in_progress',
      metadata: { 'inbox.workflow': 'wf' },
    }),
  ];
}

describe('groupBeads', () => {
  it('joins a workflow into one group titled by its request card', () => {
    const { groups, loose } = groupBeads(workflow());
    expect(groups).toHaveLength(1);
    const [group] = groups;
    expect(group?.rootId).toBe('wf');
    expect(group?.request?.id).toBe('req');
    expect(group?.titleId).toBe('req');
    expect(group?.title).toBe('카드 탭에 비즈 그래프를 보이게');
    // The request card is the title, not a member box nor a loose bead.
    expect(group?.beads.map((b) => b.id).sort()).toEqual(
      ['fin', 'impl', 'intake', 'plan', 'verify', 'wf'].sort(),
    );
    expect(loose).toEqual([]);
    // The row names in-progress steps, not the workflow root itself.
    expect(group?.inProgress.map((b) => b.id)).toEqual(['impl']);
  });

  it('keeps beads joined only through an id outside the list in one group', () => {
    // Both steps point at a closed (unlisted) root: still one group.
    const { groups, loose } = groupBeads([
      bead('a', { deps: [['tracks', 'gone']] }),
      bead('b', { metadata: { 'pc.root_bead_id': 'gone' } }),
      bead('c'),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.beads.map((b) => b.id)).toEqual(['a', 'b']);
    expect(groups[0]?.rootId).toBe('gone');
    expect(loose.map((b) => b.id)).toEqual(['c']);
  });

  it('puts beads with no dependency in the loose list, request cards without a workflow too', () => {
    const { groups, loose } = groupBeads([
      bead('x'),
      bead('y', { metadata: { 'inbox.workflow': 'not-loaded' } }),
    ]);
    expect(groups).toEqual([]);
    expect(loose.map((b) => b.id)).toEqual(['x', 'y']);
  });

  it('lists groups with in-progress work first, then the most recently touched', () => {
    const { groups } = groupBeads([
      bead('a1', { deps: [['blocks', 'a2']], updated_at: '2026-12-10T00:00:00Z' }),
      bead('a2'),
      bead('b1', { deps: [['blocks', 'b2']], updated_at: '2026-12-11T00:00:00Z' }),
      bead('b2'),
      bead('c1', { deps: [['blocks', 'c2']], status: 'in_progress' }),
      bead('c2'),
    ]);
    expect(groups.map((g) => g.key)).toEqual(['c1', 'b1', 'a1']);
  });
});

describe('layoutGroup', () => {
  it('places each bead one column right of what it waits on, root leftmost', () => {
    const beads = workflow().filter((b) => b.id !== 'req');
    const { layers, edges } = layoutGroup(beads);
    const column = (id: string) => layers.findIndex((layer) => layer.includes(id));
    // tracks does not push columns: the root stays in the first column even
    // though it "tracks" the finalize bead.
    expect(column('wf')).toBe(0);
    expect(column('intake')).toBe(0);
    expect(column('plan')).toBe(1);
    expect(column('impl')).toBe(2);
    expect(column('verify')).toBe(3);
    expect(column('fin')).toBe(4);
    // Every bead is drawn exactly once.
    expect(layers.flat().sort()).toEqual(beads.map((b) => b.id).sort());
    // Arrows run from the awaited bead to the waiting one, typed.
    expect(edges).toContainEqual({ from: 'plan', to: 'impl', kind: 'blocks' });
    expect(edges).toContainEqual({ from: 'wf', to: 'impl', kind: 'tracks' });
    expect(edges).toContainEqual({ from: 'fin', to: 'wf', kind: 'tracks' });
  });

  it('survives a dependency cycle and drops edges to beads it does not draw', () => {
    const { layers, edges } = layoutGroup([
      bead('a', { deps: [['blocks', 'b']] }),
      bead('b', {
        deps: [
          ['blocks', 'a'],
          ['blocks', 'missing'],
        ],
      }),
    ]);
    expect(layers.flat().sort()).toEqual(['a', 'b']);
    expect(edges.every((e) => e.from !== 'missing')).toBe(true);
  });
});

describe('mergeBeads', () => {
  it('lets the later (whole-workflow) read win per id', () => {
    const merged = mergeBeads([bead('a', { status: 'open' })], [bead('a', { status: 'closed' })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.status).toBe('closed');
  });
});
