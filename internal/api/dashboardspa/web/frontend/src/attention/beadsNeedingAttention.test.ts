import { describe, expect, it } from 'vitest';
import type { Bead } from 'gas-city-dashboard-shared/pc-supervisor';
import {
  buildWorkflowContext,
  inProgressCardNote,
  selectBeadsNeedingAttention,
  type BeadAttentionSession,
} from './beadsNeedingAttention';

const NOW = Date.parse('2026-06-07T12:00:00.000Z');

function bead(overrides: Partial<Bead>): Bead {
  return {
    created_at: '2026-06-07T11:00:00.000Z',
    id: 'B-0',
    issue_type: 'task',
    status: 'open',
    title: 'Bead',
    ...overrides,
  };
}

function session(overrides: Partial<BeadAttentionSession>): BeadAttentionSession {
  return {
    id: 'ci-1',
    session_name: 'worker-ci-1',
    state: 'active',
    last_active: '2026-06-07T11:58:00.000Z',
    ...overrides,
  };
}

function select(
  inputs: {
    beads?: readonly Bead[];
    escalations?: readonly Bead[];
    sessions?: readonly BeadAttentionSession[];
  },
  now = NOW,
) {
  return selectBeadsNeedingAttention(
    {
      beads: inputs.beads ?? [],
      escalations: inputs.escalations ?? [],
      ...(inputs.sessions === undefined ? {} : { sessions: inputs.sessions }),
    },
    now,
  );
}

describe('selectBeadsNeedingAttention (plasmacity-dashboard-2j8e.3)', () => {
  it('includes a ready-unclaimed bead once it has aged past the watch window', () => {
    const rows = select({
      beads: [bead({ id: 'B-ready', status: 'open', created_at: '2026-06-05T11:00:00.000Z' })],
    });
    expect(rows).toEqual([
      expect.objectContaining({ beadId: 'B-ready', reason: 'ready-unclaimed', severity: 'watch' }),
    ]);
  });

  it('escalates a long-stale ready-unclaimed bead to attention', () => {
    const rows = select({
      beads: [bead({ id: 'B-stale', status: 'open', created_at: '2026-06-01T11:00:00.000Z' })],
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({ reason: 'ready-unclaimed', severity: 'attention' }),
    );
  });

  it('does not surface a freshly-filed open bead as noise', () => {
    const rows = select({
      beads: [bead({ id: 'B-fresh', status: 'open', created_at: '2026-06-07T11:30:00.000Z' })],
    });
    expect(rows).toEqual([]);
  });

  it('does not surface an assigned open bead as ready-unclaimed', () => {
    const rows = select({
      beads: [
        bead({
          id: 'B-assigned',
          status: 'open',
          assignee: 'worker-1',
          created_at: '2026-06-01T11:00:00.000Z',
        }),
      ],
    });
    expect(rows).toEqual([]);
  });

  it('includes an abnormally-blocked (escalated) bead immediately, regardless of age', () => {
    const rows = select({
      escalations: [
        bead({
          id: 'B-esc',
          status: 'blocked',
          labels: ['pc:escalation'],
          created_at: '2026-06-07T11:55:00.000Z',
        }),
      ],
    });
    expect(rows).toEqual([
      expect.objectContaining({ beadId: 'B-esc', reason: 'escalated', severity: 'attention' }),
    ]);
  });

  it('excludes a plain dependency-blocked bead (working-as-intended queuing)', () => {
    const rows = select({
      beads: [bead({ id: 'B-dep', status: 'blocked', created_at: '2026-06-01T11:00:00.000Z' })],
    });
    expect(rows).toEqual([]);
  });

  it('excludes a closed (resolved) escalation', () => {
    const rows = select({
      escalations: [bead({ id: 'B-done', status: 'closed', labels: ['pc:escalation'] })],
    });
    expect(rows).toEqual([]);
  });

  it('does not count a P1 high-priority open bead just for its priority', () => {
    const rows = select({
      beads: [
        bead({
          id: 'B-p1',
          status: 'open',
          priority: 1,
          assignee: 'worker-1',
          created_at: '2026-06-07T11:55:00.000Z',
        }),
      ],
    });
    expect(rows).toEqual([]);
  });

  it('combines ready-unclaimed and escalated across both inputs', () => {
    const rows = select({
      beads: [bead({ id: 'B-ready', status: 'open', created_at: '2026-06-05T11:00:00.000Z' })],
      escalations: [bead({ id: 'B-esc', status: 'blocked', labels: ['pc:escalation'] })],
    });
    expect(rows.map((row) => `${row.beadId}:${row.reason}`)).toEqual([
      'B-esc:escalated',
      'B-ready:ready-unclaimed',
    ]);
  });
});

describe('stalled in-progress detection (gp-6xd)', () => {
  const inProgress = (overrides: Partial<Bead> = {}) =>
    bead({
      id: 'B-doing',
      status: 'in_progress',
      assignee: 'worker-ci-1',
      updated_at: '2026-06-07T10:00:00.000Z',
      ...overrides,
    });

  it('marks an in-progress bead with no assignee as stalled', () => {
    const rows = select({
      beads: [
        bead({ id: 'B-doing', status: 'in_progress', updated_at: '2026-06-07T10:00:00.000Z' }),
      ],
    });
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: 'B-doing',
        reason: 'stalled',
        severity: 'attention',
        summary: expect.stringContaining('담당 없음'),
      }),
    ]);
  });

  it('marks an in-progress bead as stalled when no session resolves to the assignee', () => {
    const rows = select({
      beads: [inProgress()],
      sessions: [session({ session_name: 'someone-else' })],
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({
        reason: 'stalled',
        summary: expect.stringContaining('worker-ci-1의 살아 있는 세션 없음'),
      }),
    );
  });

  it('marks an in-progress bead as stalled when its session is not in a live state', () => {
    const rows = select({
      beads: [inProgress()],
      sessions: [session({ state: 'dead' })],
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({
        reason: 'stalled',
        summary: expect.stringContaining('세션 dead'),
      }),
    );
  });

  // A closed session decodes to the empty state ("closed beads have no runtime
  // state", internal/session/info_codec.go), which must not render as the
  // dangling "stalled 3h — session ".
  it('names an ended session rather than emitting a dangling empty state', () => {
    const rows = select({
      beads: [inProgress()],
      sessions: [session({ state: '' })],
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({
        reason: 'stalled',
        summary: expect.stringContaining('세션 끝남'),
      }),
    );
    expect(rows[0]?.summary).not.toMatch(/세션\s*$/);
  });

  // `state` is free-form with no enum upstream, and the sibling reader
  // (shared/src/agents/needsYou.ts) matches it case-insensitively — a differently
  // cased spelling must not paint a healthy worker stalled.
  it('treats a live state as live regardless of case', () => {
    const rows = select({ beads: [inProgress()], sessions: [session({ state: 'Active' })] });
    expect(rows).toEqual([]);
  });

  it('marks an in-progress bead as stalled when activity is older than an hour', () => {
    const rows = select({
      beads: [inProgress()],
      sessions: [session({ last_active: '2026-06-07T10:00:00.000Z' })],
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({
        reason: 'stalled',
        summary: expect.stringContaining('활동 없음'),
      }),
    );
  });

  it('does not mark a bead with a live, recently-active session', () => {
    const rows = select({ beads: [inProgress()], sessions: [session({})] });
    expect(rows).toEqual([]);
  });

  it('a fresh bead heartbeat keeps a quiet session from reading as stalled', () => {
    const rows = select({
      beads: [inProgress({ metadata: { 'pc.last_heartbeat_at': '2026-06-07T11:59:00.000Z' } })],
      sessions: [session({ last_active: '2026-06-07T09:00:00.000Z' })],
    });
    expect(rows).toEqual([]);
  });

  it('resolves the session by pc.session_id when the assignee name does not match', () => {
    const rows = select({
      beads: [inProgress({ metadata: { 'pc.session_id': 'ci-9' } })],
      sessions: [session({ id: 'ci-9', session_name: 'renamed' })],
    });
    expect(rows).toEqual([]);
  });

  it('skips session-dependent checks when the session read failed (sessions omitted)', () => {
    const rows = select({ beads: [inProgress()] });
    expect(rows).toEqual([]);
  });

  it('does not guess stalled from a stale heartbeat alone when the session read failed', () => {
    // The worker may be alive but not heartbeating (the common pre-fix state);
    // only session data can distinguish that from a dead worker — do not guess.
    const rows = select({
      beads: [inProgress({ metadata: { 'pc.last_heartbeat_at': '2026-06-07T09:00:00.000Z' } })],
    });
    expect(rows).toEqual([]);
  });

  it('prefers a live session over a dead one carrying the same recycled name', () => {
    const rows = select({
      beads: [inProgress()],
      sessions: [session({ id: 'ci-old', state: 'dead' }), session({ id: 'ci-new' })],
    });
    expect(rows).toEqual([]);
  });

  it('resolves an assignee that is a bare session id', () => {
    const rows = select({
      beads: [inProgress({ assignee: 'ci-1' })],
      sessions: [session({ session_name: 'unrelated-name' })],
    });
    expect(rows).toEqual([]);
  });
});

describe('waiting-on-human detection (gp-6xd)', () => {
  const held = (overrides: Partial<Bead> = {}) =>
    bead({
      id: 'B-held',
      status: 'in_progress',
      assignee: 'worker-ci-1',
      updated_at: '2026-06-07T11:30:00.000Z',
      metadata: { 'pc.checkpoint_hold': 'founder design review (Taylor+Afik)' },
      ...overrides,
    });

  it('surfaces a checkpoint-held bead as watch, naming who it waits on', () => {
    const rows = select({ beads: [held()] });
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: 'B-held',
        reason: 'waiting-human',
        severity: 'watch',
        summary: expect.stringMatching(/^Taylor\+Afik .*기다리는 중/),
      }),
    ]);
  });

  it('escalates to attention once the wait passes two hours', () => {
    const rows = select({ beads: [held({ updated_at: '2026-06-07T09:00:00.000Z' })] });
    expect(rows[0]).toEqual(expect.objectContaining({ severity: 'attention' }));
  });

  it('prefers the stamped pc.waiting_on name over the hold-text parenthetical', () => {
    const rows = select({
      beads: [
        held({
          metadata: {
            'pc.checkpoint_hold': 'review (Taylor+Afik)',
            'pc.waiting_on': 'Afik',
          },
        }),
      ],
    });
    expect(rows[0]?.summary).toMatch(/^Afik .*기다리는 중/);
  });

  it('falls back to "human" when the hold names nobody', () => {
    const rows = select({
      beads: [held({ metadata: { 'pc.founder_gate': 'design signoff' } })],
    });
    expect(rows[0]?.summary).toMatch(/^사람 .*기다리는 중/);
  });

  it('recognizes a hold: label as a waiting marker', () => {
    const rows = select({
      beads: [
        bead({
          id: 'B-held',
          status: 'in_progress',
          assignee: 'worker-ci-1',
          updated_at: '2026-06-07T11:30:00.000Z',
          labels: ['hold:founder (Taylor)'],
        }),
      ],
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({
        reason: 'waiting-human',
        summary: expect.stringMatching(/^Taylor .*기다리는 중/),
      }),
    );
  });

  // The two canonical hold values (engdocs/contributors/hold-label-conventions.md,
  // internal/beadmeta/hold_labels.go). Neither carries a parenthetical, so
  // without an explicit mapping both would render the actorless "waiting on
  // human" on the most common real input.
  const heldByLabel = (label: string, overrides: Partial<Bead> = {}) =>
    bead({
      id: 'B-held',
      status: 'in_progress',
      assignee: 'worker-ci-1',
      updated_at: '2026-06-07T11:30:00.000Z',
      labels: [label],
      ...overrides,
    });

  it('names the mayor for the canonical hold:mayor label', () => {
    const rows = select({ beads: [heldByLabel('hold:mayor')] });
    expect(rows[0]).toEqual(
      expect.objectContaining({
        reason: 'waiting-human',
        summary: expect.stringMatching(/^mayor .*기다리는 중/),
      }),
    );
  });

  it('names external for the canonical hold:external label', () => {
    const rows = select({ beads: [heldByLabel('hold:external')] });
    expect(rows[0]?.summary).toMatch(/^외부 .*기다리는 중/);
  });

  it('never escalates hold:external — the next actor is outside this bd instance', () => {
    const rows = select({
      beads: [heldByLabel('hold:external', { updated_at: '2026-06-07T09:00:00.000Z' })],
    });
    expect(rows[0]).toEqual(expect.objectContaining({ severity: 'watch' }));
  });

  it('still escalates hold:mayor past two hours — the mayor is here to answer', () => {
    const rows = select({
      beads: [heldByLabel('hold:mayor', { updated_at: '2026-06-07T09:00:00.000Z' })],
    });
    expect(rows[0]).toEqual(expect.objectContaining({ severity: 'attention' }));
  });

  it('takes precedence over stalled — a parked worker is not lost, it is waiting', () => {
    const rows = select({
      beads: [held()],
      sessions: [session({ state: 'dead' })],
    });
    expect(rows.map((row) => row.reason)).toEqual(['waiting-human']);
  });

  it('takes precedence over ready-unclaimed — an open unassigned gate bead is waiting, not claimable', () => {
    const rows = select({
      beads: [
        bead({
          id: 'B-gate',
          status: 'open',
          created_at: '2026-06-01T11:00:00.000Z',
          updated_at: '2026-06-07T11:30:00.000Z',
          metadata: { 'pc.founder_gate': 'design signoff (Taylor)' },
        }),
      ],
    });
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: 'B-gate',
        reason: 'waiting-human',
        summary: expect.stringMatching(/^Taylor .*기다리는 중/),
      }),
    ]);
  });
});

describe('inProgressCardNote (gp-6xd)', () => {
  it('shows assignee and activity age for a healthy in-progress bead', () => {
    const note = inProgressCardNote(
      bead({ status: 'in_progress', assignee: 'worker-ci-1' }),
      [session({ last_active: '2026-06-07T11:52:00.000Z' })],
      NOW,
    );
    expect(note).toBe('worker-ci-1 · 8분 전 활동');
  });

  it('shows the stalled reason when the session is gone', () => {
    const note = inProgressCardNote(
      bead({
        status: 'in_progress',
        assignee: 'worker-ci-1',
        updated_at: '2026-06-06T12:00:00.000Z',
      }),
      [],
      NOW,
    );
    expect(note).toContain('멈춤');
    expect(note).toContain('살아 있는 세션 없음');
  });

  it('shows the waiting reason for a checkpoint-held bead', () => {
    const note = inProgressCardNote(
      bead({
        status: 'in_progress',
        assignee: 'worker-ci-1',
        updated_at: '2026-06-07T11:30:00.000Z',
        metadata: { 'pc.checkpoint_hold': 'gate (Afik)' },
      }),
      [session({})],
      NOW,
    );
    expect(note).toMatch(/^Afik .*기다리는 중/);
  });

  it('returns null for beads that are not in progress', () => {
    expect(inProgressCardNote(bead({ status: 'open' }), [], NOW)).toBeNull();
  });
});

// Plasma: a request card (metadata inbox.workflow), its workflow root
// (pc.kind=workflow) and a parent card carry no assignee of their own — the
// work happens on step / child cards. They are judged through those cards.
describe('workflow-aware stall check (plasma attention-stalled)', () => {
  const ROOT = 'ca-root';
  const REQUEST = 'ca-req';
  const root = (overrides: Partial<Bead> = {}) =>
    bead({
      id: ROOT,
      title: 'inbox-card',
      status: 'in_progress',
      metadata: { 'pc.kind': 'workflow' },
      ...overrides,
    });
  const request = (overrides: Partial<Bead> = {}) =>
    bead({
      id: REQUEST,
      title: '메일 보냈으면 다시 메일 목록으로 가게 바꿔 줘',
      status: 'in_progress',
      metadata: { 'inbox.workflow': ROOT },
      ...overrides,
    });
  const step = (overrides: Partial<Bead> & { kind?: string } = {}) => {
    const { kind, metadata, ...rest } = overrides;
    return bead({
      id: 'ca-step',
      title: '검증',
      status: 'open',
      updated_at: '2026-06-07T11:55:00.000Z',
      metadata: {
        'pc.root_bead_id': ROOT,
        ...(kind === undefined ? {} : { 'pc.kind': kind }),
        ...metadata,
      },
      ...rest,
    });
  };
  const dep = (on: string, type = 'blocks') => ({ issue_id: 'x', depends_on_id: on, type });

  function selectWith(
    beads: readonly Bead[],
    context: readonly Bead[],
    options: { sessions?: readonly BeadAttentionSession[]; complete?: boolean; now?: number } = {},
  ) {
    return selectBeadsNeedingAttention(
      {
        beads,
        escalations: [],
        sessions: options.sessions ?? [session({})],
        context,
        contextComplete: options.complete ?? true,
      },
      options.now ?? NOW,
    );
  }

  it('does not list a request card or its root while a step worker is alive', () => {
    const working = step({ status: 'in_progress', assignee: 'ci-1' });
    const rows = selectWith([request(), root()], [request(), root(), working]);
    expect(rows).toEqual([]);
  });

  it('keeps the old per-card check when no context is given', () => {
    const rows = select({ beads: [request()], sessions: [session({})] });
    expect(rows).toEqual([expect.objectContaining({ beadId: REQUEST, reason: 'stalled' })]);
  });

  it('lists a stalled request once (no root line) and names the step whose worker is gone', () => {
    const lost = step({ status: 'in_progress', assignee: 'ci-9' });
    const rows = selectWith([request(), root()], [request(), root(), lost]);
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: REQUEST,
        reason: 'stalled',
        summary: expect.stringContaining('검증 단계 · ci-9의 살아 있는 세션 없음'),
      }),
    ]);
  });

  it('flags a ready step nobody took for over an hour as stalled at that step', () => {
    const idle = step({ updated_at: '2026-06-07T10:50:00.000Z' });
    const rows = selectWith([request(), root()], [request(), root(), idle]);
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: REQUEST,
        reason: 'stalled',
        severity: 'attention',
        summary: '1시간째 멈춤 · 검증 단계 · 맡은 담당 없음',
      }),
    ]);
  });

  it('does not flag a ready step that opened only minutes ago', () => {
    const fresh = step({ updated_at: '2026-06-07T11:50:00.000Z' });
    expect(selectWith([request()], [request(), root(), fresh])).toEqual([]);
  });

  it('ignores spec / scope containers that stay open and unassigned for the whole run', () => {
    const spec = step({ id: 'ca-spec', kind: 'spec', updated_at: '2026-06-07T01:00:00.000Z' });
    const scope = step({ id: 'ca-scope', kind: 'scope', updated_at: '2026-06-07T01:00:00.000Z' });
    expect(selectWith([request()], [request(), root(), spec, scope])).toEqual([]);
  });

  it('treats a step blocked by another open step as queuing, not a stall', () => {
    const blocker = step({ id: 'ca-impl', title: '구현', status: 'in_progress', assignee: 'ci-1' });
    const waitingStep = step({
      id: 'ca-verify',
      updated_at: '2026-06-07T08:00:00.000Z',
      dependencies: [dep('ca-impl')],
    });
    expect(selectWith([request()], [request(), root(), blocker, waitingStep])).toEqual([]);
    // The blocker closed (gone from the complete open set) → the step is ready.
    const rows = selectWith([request()], [request(), root(), waitingStep]);
    expect(rows[0]?.summary).toContain('검증 단계 · 맡은 담당 없음');
  });

  it('does not guess a blocker closed when the open set was truncated', () => {
    const waitingStep = step({
      updated_at: '2026-06-07T08:00:00.000Z',
      dependencies: [dep('ca-unseen')],
    });
    expect(selectWith([request()], [request(), root(), waitingStep], { complete: false })).toEqual(
      [],
    );
  });

  it('puts waiting first: a held request card shows waiting even while a step works', () => {
    const held = request({
      labels: ['hold:external'],
      metadata: { 'inbox.workflow': ROOT, 'pc.waiting_on': '훈기' },
      updated_at: '2026-06-07T11:57:00.000Z',
    });
    const working = step({ status: 'in_progress', assignee: 'ci-1' });
    const rows = selectWith([held, root()], [held, root(), working]);
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: REQUEST,
        reason: 'waiting-human',
        severity: 'watch',
        summary: '훈기 3분째 기다리는 중',
      }),
    ]);
  });

  it('shows a step parked on an unanswered mail as waiting on the mail reply', () => {
    const mail = bead({
      id: 'ca-wisp-mail',
      issue_type: 'message',
      assignee: 'human',
      created_at: '2026-06-07T09:00:00.000Z',
    });
    const parked = step({
      title: '핫픽스 병합',
      updated_at: '2026-06-07T08:00:00.000Z',
      dependencies: [dep('ca-wisp-mail')],
    });
    const rows = selectWith([request(), root()], [request(), root(), parked, mail]);
    expect(rows).toEqual([
      expect.objectContaining({
        beadId: REQUEST,
        reason: 'waiting-human',
        severity: 'attention',
        summary: '핫픽스 병합 단계 · 사람 메일 답 3시간째 기다리는 중',
      }),
    ]);
  });

  it('judges a parent card by its child cards', () => {
    const parent = bead({ id: 'ca-p', title: '여백 줄이기', status: 'in_progress' });
    const busyChild = bead({
      id: 'ca-p.1',
      status: 'in_progress',
      assignee: 'ci-1',
      dependencies: [dep('ca-p', 'parent-child')],
    });
    expect(selectWith([parent], [parent, busyChild])).toEqual([]);
    const idleChild = bead({
      id: 'ca-p.1',
      status: 'open',
      updated_at: '2026-06-07T09:00:00.000Z',
      dependencies: [dep('ca-p', 'parent-child')],
    });
    expect(selectWith([parent], [parent, idleChild])[0]?.summary).toBe(
      '3시간째 멈춤 · 하위 카드 ca-p.1 · 맡은 담당 없음',
    );
  });

  it('names a request whose workflow already closed, once it sat still past an hour', () => {
    const lingering = request({ updated_at: '2026-06-07T10:00:00.000Z' });
    expect(selectWith([lingering], [lingering])[0]?.summary).toBe(
      '2시간째 멈춤 · 순서표 끝남 · 카드 열린 채',
    );
    const justEnded = request({ updated_at: '2026-06-07T11:50:00.000Z' });
    expect(selectWith([justEnded], [justEnded])).toEqual([]);
  });

  it('still lists a workflow root that no request card points at', () => {
    const idle = step({ updated_at: '2026-06-07T10:00:00.000Z' });
    const rows = selectWith([root()], [root(), idle]);
    expect(rows).toEqual([expect.objectContaining({ beadId: ROOT, reason: 'stalled' })]);
  });

  it('carries the card title, cut by characters, for the row title', () => {
    const long = request({
      title: '이걸 보고 전체 진행상황 이해하기가 힘든데?? 어떻게 하면 좋겠음? 화면을 바꿔 줘',
    });
    const rows = selectWith([long], [long, step({ updated_at: '2026-06-07T10:00:00.000Z' })]);
    expect(rows[0]?.beadTitle).toBe('이걸 보고 전체 진행상황 이해하기가 힘든데?? 어떻게…');
  });

  it('notes on the board who works which step for a moving request card', () => {
    const working = step({ status: 'in_progress', assignee: 'ci-1' });
    const context = buildWorkflowContext([request(), root(), working], true);
    expect(inProgressCardNote(request(), [session({})], NOW, context)).toBe(
      '검증 단계 · ci-1 · 2분 전 활동',
    );
  });
});

describe('wait reason line (plasma wait-reason)', () => {
  const ROOT = 'ca-root';
  const root = bead({ id: ROOT, status: 'in_progress', metadata: { 'pc.kind': 'workflow' } });
  const mail = (id: string, title: string, created_at: string) =>
    bead({ id, title, issue_type: 'message', assignee: 'human', created_at });
  const stepOf = (overrides: Partial<Bead>) =>
    bead({
      id: 'ca-step',
      status: 'open',
      updated_at: '2026-06-07T11:00:00.000Z',
      ...overrides,
      metadata: { 'pc.root_bead_id': ROOT, ...overrides.metadata },
    });
  function rowsOf(beads: readonly Bead[], context: readonly Bead[]) {
    return selectBeadsNeedingAttention(
      { beads, escalations: [], sessions: [session({})], context, contextComplete: true },
      NOW,
    );
  }

  it('held request card with a [결정] 한도초과 mail: 결정 · plain words · minutes, mail to open', () => {
    const m = mail('ca-wisp-d', '[결정] 한도초과: ca-req PR #37', '2026-06-07T11:26:00.000Z');
    const card = bead({
      id: 'ca-req',
      title: '메일 보냈으면 목록으로',
      status: 'in_progress',
      labels: ['hold:external'],
      metadata: {
        'pc.waiting_on': '훈기',
        'inbox.decision': '한도초과',
        'inbox.decision_mail': m.id,
      },
    });
    expect(rowsOf([card], [card, m])).toEqual([
      expect.objectContaining({
        beadId: 'ca-req',
        reason: 'waiting-human',
        severity: 'watch',
        summary: '결정 · 반복 한도 넘음, 다음 방법 고르기 · 34분째',
        wait: { kind: 'decide', mailId: 'ca-wisp-d' },
      }),
    ]);
  });

  it('a step that asked 시안선택: 결정 — <단계> 단계', () => {
    const m = mail('ca-wisp-q', '[결정] 시안선택: ca-step 무엇', '2026-06-07T11:00:00.000Z');
    const step = stepOf({
      title: '기획',
      dependencies: [{ issue_id: 'ca-step', depends_on_id: m.id, type: 'blocks' }],
      metadata: { 'inbox.asked': '시안선택', 'inbox.asked_mail': m.id },
    });
    const card = bead({
      id: 'ca-req',
      status: 'in_progress',
      metadata: { 'inbox.workflow': ROOT },
    });
    expect(rowsOf([card, root], [card, root, step, m])).toEqual([
      expect.objectContaining({
        beadId: 'ca-req',
        summary: '결정 · 시안 고르기 — 기획 단계 · 1시간째',
        wait: { kind: 'decide', mailId: 'ca-wisp-q' },
      }),
    ]);
  });

  it('an approval waiting over two hours escalates (drawn as the long-wait mark)', () => {
    const m = mail('ca-wisp-a', '핫픽스승인: ca-step PR #681', '2026-06-07T09:00:00.000Z');
    const step = stepOf({
      title: '핫픽스 병합',
      dependencies: [{ issue_id: 'ca-step', depends_on_id: m.id, type: 'blocks' }],
      metadata: { 'inbox.asked': '핫픽스승인', 'inbox.asked_mail': m.id },
    });
    const card = bead({
      id: 'ca-req',
      status: 'in_progress',
      metadata: { 'inbox.workflow': ROOT },
    });
    expect(rowsOf([card, root], [card, root, step, m])).toEqual([
      expect.objectContaining({
        severity: 'attention',
        summary: '승인 · 핫픽스 병합 승인 — 핫픽스 병합 단계 · 3시간째',
        wait: { kind: 'approve', mailId: 'ca-wisp-a' },
      }),
    ]);
  });

  it('a [질문] mail on a child card: 질문 — 하위 카드', () => {
    const m = mail('ca-wisp-i', '[질문] 입력부족: ca-req.1 첨부', '2026-06-07T11:50:00.000Z');
    const child = bead({
      id: 'ca-req.1',
      parent: 'ca-req',
      status: 'open',
      metadata: { 'inbox.decision_mail': m.id },
    });
    const card = bead({ id: 'ca-req', status: 'in_progress' });
    expect(rowsOf([card], [card, child, m])).toEqual([
      expect.objectContaining({
        summary: '질문 · 요청 내용 더 알려 주기 — 하위 카드 ca-req.1 · 10분째',
        wait: { kind: 'question', mailId: 'ca-wisp-i' },
      }),
    ]);
  });

  it('a gh:pr gate: 자동 대기 with the PR, never escalates', () => {
    const gate = bead({
      id: 'ca-g',
      issue_type: 'gate',
      await_type: 'gh:pr',
      await_id: 'https://github.com/o/r/pull/12',
      created_at: '2026-06-07T08:00:00.000Z',
    });
    const step = stepOf({ title: '반영', metadata: { 'inbox.gate': 'ca-g' } });
    const card = bead({
      id: 'ca-req',
      status: 'in_progress',
      labels: ['hold:mayor'],
      metadata: { 'inbox.workflow': ROOT },
    });
    expect(rowsOf([card, root], [card, root, step, gate])).toEqual([
      expect.objectContaining({
        severity: 'watch',
        summary: '자동 대기 · PR o/r#12 병합 기다림 — 반영 단계 · 4시간째',
        wait: { kind: 'auto' },
      }),
    ]);
  });

  it('another card first: 먼저 할 일', () => {
    const step = stepOf({ title: '구현', metadata: { 'inbox.prereq': 'ca-x' } });
    const card = bead({
      id: 'ca-req',
      status: 'in_progress',
      labels: ['hold:external'],
      metadata: { 'inbox.workflow': ROOT, 'pc.waiting_on': 'ca-x 먼저' },
    });
    expect(rowsOf([card, root], [card, root, step])).toEqual([
      expect.objectContaining({
        summary: '먼저 할 일 · ca-x 먼저 끝나야 함 — 구현 단계 · 1시간째',
        wait: { kind: 'prereq' },
      }),
    ]);
  });

  it('nothing written down keeps the old who · how long line', () => {
    const card = bead({
      id: 'ca-req',
      status: 'in_progress',
      labels: ['hold:external'],
      metadata: { 'pc.waiting_on': '훈기' },
      updated_at: '2026-06-07T11:40:00.000Z',
    });
    const [row] = rowsOf([card], [card]);
    expect(row?.summary).toBe('훈기 20분째 기다리는 중');
    expect(row?.wait).toBeUndefined();
  });
});

describe('elapsed phrasing for waiting / stalled (plasma attention-stalled)', () => {
  it('says minutes, not "1 hour", for a hold set three minutes ago', () => {
    const rows = select({
      beads: [
        bead({
          id: 'B-hold',
          status: 'in_progress',
          labels: ['hold:external'],
          metadata: { 'pc.waiting_on': '훈기' },
          updated_at: '2026-06-07T11:57:00.000Z',
        }),
      ],
    });
    expect(rows[0]?.summary).toBe('훈기 3분째 기다리는 중');
  });

  it('says minutes for a stall shorter than an hour', () => {
    const rows = select({
      beads: [bead({ id: 'B-s', status: 'in_progress', updated_at: '2026-06-07T11:40:00.000Z' })],
    });
    expect(rows[0]?.summary).toBe('20분째 멈춤 · 담당 없음');
  });
});
