// Mail senders are usually clean aliases ("mayor"), but a worker in a
// worktree can report its sender as a filesystem path, e.g.
// "/home/ds/gascity-packs/gascity-packs-polecat-1". Format that for display
// as "rig · agent" (e.g. "gascity-packs · polecat-1"); pass clean aliases
// through unchanged.
import { canonicalRigLabel } from '../hooks/projectOf';
import { MAIL } from './ko/mail';

/** Reserved sender the city's automatic runs (orders) mail as; see pc mail send --from controller. */
export const CONTROLLER_MAIL_SENDER = 'controller';

/**
 * A recipient for display. `human` is the operator mailbox agents and
 * automatic runs write to, so it reads as the operator. (Senders keep the raw
 * `human`: older automatic mail was sent under that default identity.)
 */
export function formatMailRecipient(to: string): string {
  return to.trim().toLowerCase() === 'human' ? MAIL.operatorRecipient : formatMailSender(to);
}

export function formatMailSender(from: string): string {
  const raw = from.trim();
  if (raw.length === 0) return raw;
  if (raw === CONTROLLER_MAIL_SENDER) return MAIL.controllerSender;
  if (!raw.includes('/') && !raw.includes('\\')) return raw;

  const parts = raw.split(/[\\/]/).filter((p) => p.length > 0);
  const agentSeg = parts[parts.length - 1];
  if (agentSeg === undefined) return raw;
  const rawRig = parts[parts.length - 2];
  if (rawRig === undefined) return agentSeg;

  // Drop a redundant "<rig>-" prefix the worktree dir often carries
  // ("gascity-packs-polecat-1" under ".../gascity-packs" → "polecat-1"),
  // then canonicalize the rig ("plasmacity-main" → "plasmacity").
  const agent = agentSeg.startsWith(`${rawRig}-`) ? agentSeg.slice(rawRig.length + 1) : agentSeg;
  return `${canonicalRigLabel(rawRig)} · ${agent}`;
}
