import { useAgentNameBook } from '../../contexts/AgentNamesContext';
import { resolveMailParty } from '../../lib/agentNames';

/**
 * A mail sender or recipient as it reads ("reviewer", "나"). The full internal
 * identity ("inbox.reviewer", "inbox.reviewer (ca-wisp-6ild0)") shows on hover.
 */
export function MailPartyName({ raw, className }: { raw: string; className?: string }) {
  const party = resolveMailParty(raw, useAgentNameBook());
  return (
    <span className={className} title={party.title ?? undefined}>
      {party.label}
    </span>
  );
}
