import { describe, expect, it } from 'vitest';
import type { AttentionItem } from './compose';
import {
  attentionBeadIds,
  beadIdFromHref,
  collapseByRequest,
  compareRequestAttention,
  onLooseBeadOnly,
  requestAttentionKind,
} from './requestAttention';

function item(beadId: string, reason: string, extra: Partial<AttentionItem> = {}): AttentionItem {
  return {
    id: `beads:${beadId}:${reason}`,
    domain: 'beads',
    severity: 'watch',
    title: beadId,
    href: `/beads?bead=${beadId}`,
    ...extra,
  };
}

describe('beadIdFromHref', () => {
  it('reads the bead query param of an attention href', () => {
    expect(beadIdFromHref('/beads?bead=B-1')).toBe('B-1');
    expect(beadIdFromHref('/beads')).toBeNull();
    expect(beadIdFromHref(undefined)).toBeNull();
  });
});

describe('requestAttentionKind', () => {
  it('names the kind from the id suffix and skips status items', () => {
    expect(requestAttentionKind(item('s', 'mayor-decision'))).toBe('decision');
    expect(requestAttentionKind(item('r', 'waiting-human'))).toBe('waiting-human');
    expect(
      requestAttentionKind({ id: 'beads:partial', domain: 'beads', severity: 'watch', title: 'x' }),
    ).toBeNull();
  });
});

describe('compareRequestAttention', () => {
  it('puts a decision before a wait, and the older wait first', () => {
    const decision = item('s', 'mayor-decision', { updatedAt: '2026-01-02T00:00:00Z' });
    const oldWait = item('a', 'waiting-human', { updatedAt: '2026-01-01T00:00:00Z' });
    const newWait = item('b', 'waiting-human', { updatedAt: '2026-01-03T00:00:00Z' });
    expect([newWait, oldWait, decision].sort(compareRequestAttention)).toEqual([
      decision,
      oldWait,
      newWait,
    ]);
  });
});

describe('collapseByRequest', () => {
  it('keeps the best item per request and carries the folded cards', () => {
    const decision = item('step', 'mayor-decision', { severity: 'watch', relatedIds: ['wf'] });
    const hold = item('req', 'waiting-human', { severity: 'attention' });
    const other = item('lone', 'stalled');
    const status: AttentionItem = {
      id: 'beads:partial',
      domain: 'beads',
      severity: 'watch',
      title: 'list incomplete',
    };
    const keyOf = (id: string) => (id === 'wf' || id === 'req' ? 'R' : null);

    const out = collapseByRequest([hold, status, decision, other], keyOf);

    expect(out.map((i) => i.id)).toEqual([
      'beads:step:mayor-decision',
      'beads:partial',
      'beads:lone:stalled',
    ]);
    // Strongest severity of the folded set; every folded card stays findable.
    expect(out[0]?.severity).toBe('attention');
    expect(attentionBeadIds(out[0] as AttentionItem)).toEqual(['step', 'wf', 'req']);
  });
});

describe('onLooseBeadOnly', () => {
  const keyOf = (id: string) => (id === 'req' || id === 'wf' ? 'R' : null);
  const loose = new Set(['work-1']);

  it('is true for an item on a listed bead that belongs to no request', () => {
    expect(onLooseBeadOnly(item('work-1', 'ready-unclaimed'), loose, keyOf)).toBe(true);
  });

  it('is false when the item also names a request', () => {
    const decision = item('work-1', 'mayor-decision', { relatedIds: ['wf'] });
    expect(onLooseBeadOnly(decision, loose, keyOf)).toBe(false);
  });

  it('is false for a card outside the list and for status items', () => {
    expect(onLooseBeadOnly(item('gone', 'stalled'), loose, keyOf)).toBe(false);
    const status: AttentionItem = {
      id: 'beads:partial',
      domain: 'beads',
      severity: 'watch',
      title: 'list incomplete',
    };
    expect(onLooseBeadOnly(status, loose, keyOf)).toBe(false);
  });
});
