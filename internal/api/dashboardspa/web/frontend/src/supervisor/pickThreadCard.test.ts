import { describe, expect, it } from 'vitest';
import { pickThreadCard, type SupervisorBead } from './beadReads';

function bead(id: string, status: string, metadata: Record<string, string>): SupervisorBead {
  return {
    id,
    title: id,
    status,
    issue_type: 'task',
    created_at: '2026-12-21T02:00:00Z',
    metadata: { 'inbox.thread': 't1', ...metadata },
  };
}

describe('pickThreadCard (ca-fhac1n)', () => {
  const request = bead('req', 'closed', { 'inbox.workflow': 'wf' });
  const reply = bead('reply', 'closed', { 'inbox.kind': 'thread-reply' });
  const openReply = bead('reply-open', 'open', { 'inbox.kind': 'thread-reply' });
  const step = bead('step', 'open', { 'pc.step_id': 'plan-work' });

  it('picks the request card even when a closed [답장] card comes first (finished request)', () => {
    expect(pickThreadCard([reply, request])?.id).toBe('req');
  });

  it('picks the request card while a [답장] card or step card is still open', () => {
    expect(pickThreadCard([openReply, step, request])?.id).toBe('req');
  });

  it('prefers an open request card over a closed one', () => {
    const openRequest = bead('req-open', 'open', { 'inbox.workflow': 'wf2' });
    expect(pickThreadCard([request, openRequest])?.id).toBe('req-open');
  });

  it('falls back to a plain card, then to any card, then null', () => {
    const plain = bead('plain', 'closed', {});
    expect(pickThreadCard([openReply, plain])?.id).toBe('plain');
    expect(pickThreadCard([reply, openReply])?.id).toBe('reply-open');
    expect(pickThreadCard([])).toBeNull();
  });
});
