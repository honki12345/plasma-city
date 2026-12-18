import { useAgentNameBook } from '../../contexts/AgentNamesContext';
import { resolveMailParty } from '../../lib/agentNames';
import { MAIL } from '../../lib/ko/mail';

/**
 * The letter a mail sender's circle shows: the first letter of the name as it
 * reads, skipping a binding prefix so 「inbox.mayor」 and
 * 「inbox__planner-ca-wisp-3y0pok」 show M and P rather than I for everyone.
 */
export function mailInitial(label: string): string {
  const name = label.trim().replace(/^.*(?:\.|__)(?=.)/, '');
  const first = [...name][0] ?? '·';
  return first.toUpperCase();
}

/**
 * A round initial badge for a mail sender (Gmail-style conversation): it marks
 * where each mail starts even when the line between mails is thin. 「나」 wears
 * the accent; agents and the city wear the muted tone, so the two sides of a
 * conversation read apart in light and dark themes alike.
 */
export function MailAvatar({ raw, size }: { raw: string; size: 'sm' | 'lg' }) {
  const label = resolveMailParty(raw, useAgentNameBook()).label;
  const me = label === MAIL.operatorRecipient;
  const box = size === 'lg' ? 'w-9 h-9 text-title' : 'w-6 h-6 text-label';
  const tone = me ? 'bg-accent text-surface' : 'bg-fg-muted text-surface';
  return (
    <span
      aria-hidden="true"
      data-mail-avatar={me ? 'me' : 'other'}
      className={`${box} ${tone} shrink-0 inline-flex items-center justify-center rounded-full font-semibold leading-none select-none`}
    >
      {mailInitial(label)}
    </span>
  );
}
