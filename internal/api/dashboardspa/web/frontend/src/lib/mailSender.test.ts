import { describe, expect, it } from 'vitest';
import { formatMailRecipient, formatMailSender } from './mailSender';

describe('formatMailSender', () => {
  it('passes clean aliases through', () => {
    expect(formatMailSender('mayor')).toBe('mayor');
    expect(formatMailSender('gascity-packs.project-lead')).toBe('gascity-packs.project-lead');
  });
  it('formats a worktree path as rig · agent, stripping the redundant rig prefix', () => {
    expect(formatMailSender('/home/ds/gascity-packs/gascity-packs-polecat-1')).toBe(
      'gascity-packs · polecat-1',
    );
  });
  it('canonicalizes a -main worktree rig to its base rig', () => {
    expect(formatMailSender('/home/ds/plasmacity-main/plasmacity-maintenance-pl')).toBe(
      'plasmacity · plasmacity-maintenance-pl',
    );
    expect(formatMailSender('/home/ds/gascity-packs-main/gascity-packs-pl')).toBe(
      'gascity-packs · gascity-packs-pl',
    );
  });
  it('handles a plain rig/agent path', () => {
    expect(formatMailSender('plasmacity/polecat-2')).toBe('plasmacity · polecat-2');
  });
  it('shows the controller identity as the automatic runs of the city', () => {
    expect(formatMailSender('controller')).toBe('controller');
  });
  it('shows the operator mailbox recipient as the operator', () => {
    expect(formatMailRecipient('human')).toBe('나');
    expect(formatMailRecipient('mayor')).toBe('mayor');
  });
  it('returns the basename when there is no parent segment', () => {
    expect(formatMailSender('/polecat-9')).toBe('polecat-9');
  });
});
