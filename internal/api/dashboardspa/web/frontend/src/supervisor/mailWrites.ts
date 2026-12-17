import { activeCityOrThrow } from '../api/cityBase';
import { supervisorApi } from './client';

export interface MailComposeDraft {
  to: string;
  subject: string;
  body: string;
}

export interface MailReplyDraft {
  body: string;
}

export interface MailActionTarget {
  id: string;
  rig?: string;
}

export async function sendSupervisorMail(
  draft: MailComposeDraft,
  operatorWireAlias: string,
): Promise<void> {
  await supervisorApi().sendMail(activeCityOrThrow('send supervisor mail'), {
    ...draft,
    from: operatorWireAlias,
  });
}

export async function markSupervisorMailRead(message: MailActionTarget): Promise<void> {
  await supervisorApi().markMailRead(
    activeCityOrThrow('mark supervisor mail read'),
    message.id,
    mailActionQuery(message),
  );
}

export async function markSupervisorMailUnread(message: MailActionTarget): Promise<void> {
  await supervisorApi().markMailUnread(
    activeCityOrThrow('mark supervisor mail unread'),
    message.id,
    mailActionQuery(message),
  );
}

export async function archiveSupervisorMail(message: MailActionTarget): Promise<void> {
  await supervisorApi().archiveMail(
    activeCityOrThrow('archive supervisor mail'),
    message.id,
    mailActionQuery(message),
  );
}

export async function replySupervisorMail(
  message: MailActionTarget,
  draft: MailReplyDraft,
  operatorWireAlias: string,
): Promise<void> {
  await supervisorApi().replyMail(
    activeCityOrThrow('reply supervisor mail'),
    message.id,
    {
      ...draft,
      from: operatorWireAlias,
    },
    mailActionQuery(message),
  );
}

function mailActionQuery(message: MailActionTarget): { rig: string } | undefined {
  return message.rig === undefined || message.rig.length === 0 ? undefined : { rig: message.rig };
}

/**
 * What happened to a reply's recipient after the reply was written to its
 * mailbox. Mail always lands in the mailbox; an agent reads it on its next
 * turn (or when it starts, via the mail-check hook), so a sleeping agent
 * would sit on the reply until something woke it.
 */
export type ReplyDelivery =
  /** The UI is still looking up the recipient's session. */
  | { kind: 'checking' }
  /** The recipient's session is awake and will read it on its next turn. */
  | { kind: 'delivered'; session: string }
  /** The session was asleep/stopped; the wake request was accepted. */
  | { kind: 'waking'; session: string }
  /** The session is asleep and could not be woken (reason from the server). */
  | { kind: 'sleeping'; session: string; reason: string }
  /** No session answers to that mailbox (it stays in the mailbox). */
  | { kind: 'no-session' }
  /** The session list could not be read; delivery state is unknown. */
  | { kind: 'unknown'; reason: string };

const AWAKE_STATES: ReadonlySet<string> = new Set([
  'active',
  'running',
  'awake',
  'creating',
  'starting',
]);
const WAKEABLE_STATES: ReadonlySet<string> = new Set([
  'asleep',
  'idle',
  'stopped',
  'suspended',
  'drained',
  'detached',
]);

/**
 * After replying to `recipient` (the agent who wrote the original mail), find
 * the session behind that mailbox and wake it when it is asleep, so the reply
 * is not stranded. Best-effort: the reply itself has already been sent.
 */
export async function deliverReplyToRecipient(recipient: string): Promise<ReplyDelivery> {
  const city = activeCityOrThrow('deliver mail reply');
  const target = recipient.trim().toLowerCase();
  let sessions;
  try {
    sessions = (await supervisorApi().listSessions(city)).items ?? [];
  } catch (err) {
    return { kind: 'unknown', reason: err instanceof Error ? err.message : String(err) };
  }
  const matches = sessions.filter((s) =>
    [s.alias, s.session_name, s.id, s.title].some(
      (name) => typeof name === 'string' && name.toLowerCase() === target,
    ),
  );
  if (matches.length === 0) return { kind: 'no-session' };
  const awake = matches.find((s) => s.running || AWAKE_STATES.has(s.state));
  if (awake !== undefined) return { kind: 'delivered', session: awake.alias ?? awake.session_name };
  const session = matches[0]!;
  const name = session.alias ?? session.session_name;
  if (!WAKEABLE_STATES.has(session.state)) {
    return { kind: 'sleeping', session: name, reason: session.state };
  }
  try {
    await supervisorApi().wakeSession(city, session.id);
    return { kind: 'waking', session: name };
  } catch (err) {
    return {
      kind: 'sleeping',
      session: name,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
