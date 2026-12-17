import { describe, expect, it } from 'vitest';
import type { Bead } from 'gas-city-dashboard-shared/pc-supervisor';
import { durationMs, parseMailSubject, waitReasonOf, type WaitLookup } from './waitReason';

function bead(overrides: Partial<Bead>): Bead {
  return {
    created_at: '2026-06-07T11:00:00.000Z',
    updated_at: '2026-06-07T11:10:00.000Z',
    id: 'B-0',
    issue_type: 'task',
    status: 'open',
    title: 'Bead',
    ...overrides,
  };
}

function mail(id: string, title: string, overrides: Partial<Bead> = {}): Bead {
  return bead({
    id,
    title,
    issue_type: 'message',
    assignee: 'human',
    created_at: '2026-06-07T11:20:00.000Z',
    ...overrides,
  });
}

function lookup(beads: readonly Bead[], complete = true): WaitLookup {
  return { byId: new Map(beads.map((b) => [b.id, b])), complete };
}

const CARD = bead({ id: 'ca-req', status: 'in_progress', title: '요청' });
const dep = (on: string) => ({ issue_id: 'x', depends_on_id: on, type: 'blocks' });

describe('waitReasonOf — verdict name first', () => {
  it('a step that asked 시안선택 is a decision, on that step, since the mail', () => {
    const m = mail('ca-wisp-q', '[결정] 시안선택: ca-step 무엇을 보일지');
    const step = bead({
      id: 'ca-step',
      title: '기획',
      metadata: { 'inbox.asked': '시안선택', 'inbox.asked_mail': m.id },
    });
    expect(waitReasonOf(CARD, [step], lookup([CARD, step, m]))).toEqual(
      expect.objectContaining({
        kind: 'decide',
        verdict: '시안선택',
        step,
        mailId: 'ca-wisp-q',
        since: m.created_at,
      }),
    );
  });

  it('핫픽스승인 is an approval even when the mail carries no tag (old subject)', () => {
    const m = mail('ca-wisp-a', '핫픽스승인: ca-step 무엇 (PR #681)');
    const step = bead({
      id: 'ca-step',
      metadata: { 'inbox.asked': '핫픽스승인', 'inbox.asked_mail': m.id },
    });
    expect(waitReasonOf(CARD, [step], lookup([step, m]))?.kind).toBe('approve');
  });

  it('a request card decision (한도초과) is a decision without a step', () => {
    const m = mail('ca-wisp-d', '[결정] 한도초과: ca-req 메일 뒤 목록으로');
    const card = bead({
      ...CARD,
      metadata: { 'inbox.decision': '한도초과', 'inbox.decision_mail': m.id },
    });
    const why = waitReasonOf(card, [], lookup([card, m]));
    expect(why).toEqual(
      expect.objectContaining({ kind: 'decide', verdict: '한도초과', mailId: m.id }),
    );
    expect(why?.step).toBeUndefined();
  });

  it('입력부족 / 저장소모름 / 권한없음 are questions', () => {
    for (const verdict of ['입력부족', '저장소모름', '권한없음']) {
      const step = bead({ id: 'ca-s', metadata: { 'inbox.asked': verdict } });
      expect(waitReasonOf(CARD, [step], undefined)?.kind).toBe('question');
    }
  });

  it('skips a question already answered (inbox.human_answer) or whose mail closed', () => {
    const answered = bead({
      id: 'ca-s1',
      metadata: { 'inbox.asked': '시안선택', 'inbox.human_answer': '1안' },
    });
    const archived = bead({
      id: 'ca-s2',
      metadata: { 'inbox.asked': '정책결정', 'inbox.asked_mail': 'ca-wisp-gone' },
    });
    // complete open set without the mail → the mail was archived (answered)
    expect(waitReasonOf(CARD, [answered, archived], lookup([answered, archived]))).toBeNull();
    // incomplete set: the mail may just be unseen, keep it
    expect(waitReasonOf(CARD, [archived], lookup([archived], false))?.kind).toBe('decide');
  });

  it('reads the verdict off a human gate title or its await id', () => {
    const gate = bead({
      id: 'ca-g',
      issue_type: 'gate',
      await_type: 'human',
      title: 'Gate: human 작업차단 ca-step',
    });
    const step = bead({ id: 'ca-step', dependencies: [dep('ca-g')] });
    expect(waitReasonOf(CARD, [step], lookup([gate, step]))?.kind).toBe('question');
    const approval = bead({
      ...gate,
      title: 'Gate: human hotfix-approval',
      await_id: 'hotfix-approval',
    });
    expect(waitReasonOf(CARD, [step], lookup([approval, step]))).toEqual(
      expect.objectContaining({ kind: 'approve', verdict: '핫픽스승인' }),
    );
  });
});

describe('waitReasonOf — mail tag next', () => {
  it('[질문] with an unknown verdict is a question', () => {
    const m = mail('ca-wisp-q', '[질문] 새판정: ca-step 무엇');
    const step = bead({ id: 'ca-step', dependencies: [dep(m.id)] });
    expect(waitReasonOf(CARD, [step], lookup([step, m]))).toEqual(
      expect.objectContaining({ kind: 'question', verdict: '새판정', mailId: m.id }),
    );
  });

  it('[결정] without a verdict is a decision named by the mail subject', () => {
    const m = mail('ca-wisp-x', '[결정] 어느 쪽으로 갈지 골라 주세요');
    const child = bead({ id: 'ca-req.1', metadata: { 'inbox.decision_mail': m.id } });
    expect(waitReasonOf(CARD, [child], lookup([child, m]))).toEqual(
      expect.objectContaining({ kind: 'decide', mailSubject: '어느 쪽으로 갈지 골라 주세요' }),
    );
  });

  it('a verdict nobody mapped, with no tag, is a plain wait that still names it', () => {
    const m = mail('ca-wisp-o', '보류: ca-step 다시 하라는 말');
    const step = bead({ id: 'ca-step', dependencies: [dep(m.id)] });
    expect(waitReasonOf(CARD, [step], lookup([step, m]))).toEqual(
      expect.objectContaining({ kind: 'other', verdict: '보류' }),
    );
  });

  it('a mail with neither verdict nor tag says nothing (caller keeps the old text)', () => {
    const m = mail('ca-wisp-n', 'Bead');
    const step = bead({ id: 'ca-step', dependencies: [dep(m.id)] });
    expect(waitReasonOf(CARD, [step], lookup([step, m]))).toBeNull();
  });
});

describe('waitReasonOf — gate kind last', () => {
  const blocked = (gate: Bead, extra: Partial<Bead> = {}) =>
    bead({ id: 'ca-step', title: '구현', dependencies: [dep(gate.id)], ...extra });

  it('a timer gate is an automatic wait due at created + timeout', () => {
    const gate = bead({
      id: 'ca-g',
      issue_type: 'gate',
      await_type: 'timer',
      title: 'Gate: timer',
      created_at: '2026-06-07T11:00:00.000Z',
      // bd writes Go nanoseconds
      timeout: String(30 * 60 * 1e9),
    });
    const due = new Date(Date.parse('2026-06-07T11:30:00.000Z'));
    const hhmm = `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
    expect(waitReasonOf(CARD, [blocked(gate)], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'auto', gateType: 'timer', gateTarget: hhmm }),
    );
  });

  it('a gh:pr gate names the PR; a gh:run gate names the run', () => {
    const pr = bead({
      id: 'ca-g',
      issue_type: 'gate',
      await_type: 'gh:pr',
      await_id: 'https://github.com/honki12345/plasma-city/pull/37',
    });
    expect(waitReasonOf(CARD, [blocked(pr)], lookup([pr]))).toEqual(
      expect.objectContaining({ kind: 'auto', gateTarget: 'honki12345/plasma-city#37' }),
    );
    const run = bead({ id: 'ca-g', issue_type: 'gate', await_type: 'gh:run', await_id: '4977' });
    expect(waitReasonOf(CARD, [blocked(run)], lookup([run]))).toEqual(
      expect.objectContaining({ kind: 'auto', gateType: 'gh:run', gateTarget: '4977' }),
    );
  });

  it('finds the gate through inbox.gate as well, and ignores a closed gate', () => {
    const gate = bead({ id: 'ca-g', issue_type: 'gate', await_type: 'gh:pr', await_id: '12' });
    const step = bead({ id: 'ca-step', metadata: { 'inbox.gate': 'ca-g' } });
    expect(waitReasonOf(CARD, [step], lookup([gate]))?.gateTarget).toBe('#12');
    const closed = bead({ ...gate, status: 'closed' });
    expect(waitReasonOf(CARD, [step], lookup([closed]))).toBeNull();
  });

  it('reads the verdict off a 「기다림: <판정> — …」 gate title too', () => {
    const gate = bead({
      id: 'ca-g',
      issue_type: 'gate',
      await_type: 'human',
      title: '기다림: 시안선택 — 메일 아래 과정 보이기',
    });
    expect(waitReasonOf(CARD, [blocked(gate)], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'decide', verdict: '시안선택' }),
    );
  });

  it('a bead gate or inbox.prereq means another card first', () => {
    const gate = bead({ id: 'ca-g', issue_type: 'gate', await_type: 'bead', await_id: 'ca-ov86' });
    expect(waitReasonOf(CARD, [blocked(gate)], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'prereq', prereqId: 'ca-ov86' }),
    );
    const step = bead({ id: 'ca-step', metadata: { 'inbox.prereq': 'ca-x' } });
    expect(waitReasonOf(CARD, [step], lookup([step]))).toEqual(
      expect.objectContaining({ kind: 'prereq', prereqId: 'ca-x', step }),
    );
  });

  it('a question asked on a step outranks a gate on another step', () => {
    const gate = bead({ id: 'ca-g', issue_type: 'gate', await_type: 'timer' });
    const asked = bead({ id: 'ca-a', metadata: { 'inbox.asked': '정책결정' } });
    expect(waitReasonOf(CARD, [blocked(gate), asked], lookup([gate]))?.kind).toBe('decide');
  });

  it('nothing written down → null', () => {
    expect(waitReasonOf(CARD, [bead({ id: 'ca-step' })], lookup([]))).toBeNull();
  });
});

describe('waitReasonOf — wait gate card first (card-wait.sh wait.kind)', () => {
  const waitGate = (kind: string, extra: Partial<Bead> = {}, meta: Record<string, string> = {}) =>
    bead({
      id: 'ca-g',
      issue_type: 'gate',
      title: `기다림: ${kind}`,
      created_at: '2026-06-07T11:05:00.000Z',
      ...extra,
      metadata: { 'wait.kind': kind, 'wait.step': 'ca-step', 'wait.request': 'ca-req', ...meta },
    });
  const parked = (gate: Bead, metadata: Record<string, string> = {}) =>
    bead({ id: 'ca-step', title: '조사', metadata: { 'inbox.gate': gate.id, ...metadata } });

  it('a mail gate reads the verdict on the gate, opens the mail, since the gate', () => {
    const m = mail('ca-wisp-q', '[질문] 저장소모름: ca-step 어느 저장소');
    const gate = waitGate(
      'mail',
      { await_type: 'bead', await_id: m.id },
      { 'wait.target': m.id, 'wait.verdict': '핫픽스승인' },
    );
    const step = parked(gate);
    expect(waitReasonOf(CARD, [step], lookup([step, gate, m]))).toEqual(
      expect.objectContaining({
        kind: 'approve',
        verdict: '핫픽스승인',
        mailId: m.id,
        step,
        since: gate.created_at,
      }),
    );
  });

  it('a mail gate is not "another card first" even though it is a bead gate', () => {
    const gate = waitGate(
      'mail',
      { await_type: 'bead', await_id: 'ca-wisp-x' },
      { 'wait.target': 'ca-wisp-x', 'wait.reason': '입구 담당에게 물음' },
    );
    const step = bead({ id: 'ca-step', dependencies: [dep(gate.id)] });
    expect(waitReasonOf(CARD, [step], lookup([step, gate]))).toEqual(
      expect.objectContaining({
        kind: 'question',
        mailId: 'ca-wisp-x',
        mailSubject: '입구 담당에게 물음',
      }),
    );
  });

  it('a mail gate without a verdict falls back to the mail tag', () => {
    const m = mail('ca-wisp-d', '[결정] ca-step 안 고르기');
    const gate = waitGate('mail', { await_type: 'bead', await_id: m.id }, { 'wait.target': m.id });
    const step = parked(gate);
    expect(waitReasonOf(CARD, [step], lookup([step, gate, m]))?.kind).toBe('decide');
  });

  it('the wait gate outranks a question written on another step', () => {
    const gate = waitGate('pr', {
      await_type: 'gh:pr',
      await_id: 'https://github.com/o/r/pull/12',
    });
    const asked = bead({ id: 'ca-a', metadata: { 'inbox.asked': '정책결정' } });
    expect(waitReasonOf(CARD, [parked(gate), asked], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'auto', gateType: 'gh:pr', gateTarget: 'o/r#12' }),
    );
  });

  it('card → another card first (inbox.prereq names the request card, else the target)', () => {
    const gate = waitGate(
      'card',
      { await_type: 'bead', await_id: 'ca-wf' },
      { 'wait.target': 'ca-wf' },
    );
    expect(waitReasonOf(CARD, [parked(gate)], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'prereq', prereqId: 'ca-wf' }),
    );
    expect(
      waitReasonOf(CARD, [parked(gate, { 'inbox.prereq': 'ca-x' })], lookup([gate]))?.prereqId,
    ).toBe('ca-x');
  });

  it('timer → automatic, due at created + timeout', () => {
    const gate = waitGate('timer', { await_type: 'timer', timeout: String(30 * 60 * 1e9) });
    const due = new Date(Date.parse('2026-06-07T11:35:00.000Z'));
    const hhmm = `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
    expect(waitReasonOf(CARD, [parked(gate)], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'auto', gateType: 'timer', gateTarget: hhmm }),
    );
  });

  it('ci → automatic, the run it waits for (a timer re-check underneath)', () => {
    const gate = waitGate(
      'ci',
      { await_type: 'timer', timeout: String(15 * 60 * 1e9) },
      { 'wait.target': 'https://github.com/o/r/actions/runs/4977' },
    );
    expect(waitReasonOf(CARD, [parked(gate)], lookup([gate]))).toEqual(
      expect.objectContaining({ kind: 'auto', gateType: 'gh:run', gateTarget: 'o/r 4977' }),
    );
  });

  it('a closed wait gate says nothing', () => {
    const gate = waitGate('timer', { await_type: 'timer', status: 'closed' });
    expect(waitReasonOf(CARD, [parked(gate)], lookup([gate]))).toBeNull();
  });
});

describe('parseMailSubject', () => {
  it('reads tag and verdict, skipping Re:', () => {
    expect(parseMailSubject('[결정] 한도초과: ca-3suu 메일 (PR #37)')).toEqual(
      expect.objectContaining({ tag: '결정', verdict: '한도초과' }),
    );
    expect(parseMailSubject('Re: 범위초과: ca-fgst (ERP 탭 줄 여백)')).toEqual(
      expect.objectContaining({ verdict: '범위초과' }),
    );
    expect(parseMailSubject('[질문] 입력부족: ca-wuy.1 첨부')).toEqual(
      expect.objectContaining({ tag: '질문', verdict: '입력부족' }),
    );
  });

  it('does not read ordinary colons as a verdict', () => {
    expect(parseMailSubject('city warm-up: 9 doctor check(s) failed').verdict).toBeUndefined();
    expect(parseMailSubject('Re: 메일-보낸후').verdict).toBeUndefined();
  });
});

describe('durationMs', () => {
  it('reads Go nanoseconds and duration strings', () => {
    expect(durationMs(120_000_000_000)).toBe(120_000);
    expect(durationMs('1800000000000')).toBe(1_800_000);
    expect(durationMs('1h30m')).toBe(5_400_000);
    expect(durationMs('1h0m0s')).toBe(3_600_000);
    expect(durationMs(undefined)).toBeNull();
    expect(durationMs('soon')).toBeNull();
  });
});
