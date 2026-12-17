// How an agent reads in mail: its name without the pack prefix ("reviewer"
// for "inbox.reviewer"). Mail is addressed with internal identities — the
// agent template ("inbox.reviewer"), a pool member ("inbox.reviewer-2"), a
// session bead id ("ca-wisp-6ild0") or a runtime session name
// ("inbox__reviewer-ca-wisp-6ild0"). The agent list (GET /agents: name, pool
// and the pack that brought it in) says which prefix is the pack's; the
// session list (GET /sessions?state=all, open and closed) maps a session back
// to its template. The internal identity never changes; the UI shows the full
// name on hover.
import { CONTROLLER_MAIL_SENDER, formatMailSender } from './mailSender';
import { MAIL } from './ko/mail';

export interface AgentNameSource {
  name: string;
  pool?: string | undefined;
  /** The import binding ([imports.<pack>]) the agent came from. */
  pack?: string | undefined;
}

export interface SessionNameSource {
  id: string;
  template?: string | undefined;
  alias?: string | undefined;
  session_name?: string | undefined;
}

export interface AgentName {
  /** The agent template ("inbox.reviewer"). */
  template: string;
  /** The template without its pack prefix ("reviewer"). */
  label: string;
}

/** Lower-cased identity → agent. */
export type AgentNameBook = ReadonlyMap<string, AgentName>;

export const EMPTY_AGENT_NAME_BOOK: AgentNameBook = new Map();

/**
 * "inbox.reviewer" from pack "inbox" → "reviewer". A rig-scoped template keeps
 * its rig ("stretta-web/core.control-dispatcher" → "stretta-web/control-dispatcher").
 */
export function stripPackPrefix(template: string, pack: string | undefined): string {
  if (pack === undefined || pack.length === 0) return template;
  const slash = template.lastIndexOf('/');
  const rig = template.slice(0, slash + 1);
  const base = template.slice(slash + 1);
  const prefix = `${pack}.`;
  if (!base.startsWith(prefix) || base.length === prefix.length) return template;
  return rig + base.slice(prefix.length);
}

/**
 * Builds the identity → agent book from the agent list (template and pool
 * member names) and the session list (session id, alias and runtime session
 * name, via the session's template).
 */
export function buildAgentNameBook(
  agents: ReadonlyArray<AgentNameSource>,
  sessions: ReadonlyArray<SessionNameSource>,
): AgentNameBook {
  const book = new Map<string, AgentName>();
  const put = (key: string | undefined, agent: AgentName) => {
    const k = key?.trim().toLowerCase();
    if (k === undefined || k.length === 0 || book.has(k)) return;
    book.set(k, agent);
  };
  for (const agent of agents) {
    const template = (agent.pool ?? agent.name).trim();
    if (template.length === 0) continue;
    const entry = { template, label: stripPackPrefix(template, agent.pack) };
    put(template, entry);
    put(agent.name, entry);
  }
  for (const session of sessions) {
    const template = session.template?.trim().toLowerCase();
    if (template === undefined || template.length === 0) continue;
    const entry = book.get(template);
    if (entry === undefined) continue;
    put(session.id, entry);
    put(session.alias, entry);
    put(session.session_name, entry);
  }
  return book;
}

/**
 * A runtime session name carries its template: "inbox__reviewer-ca-wisp-6ild0"
 * is template "inbox.reviewer" (dots become "__") plus "-<bead id>". Used when
 * the session itself is not listed.
 */
function templateOfSessionName(raw: string): string | null {
  const match = /^(.+?)-[a-z0-9]+-wisp-[a-z0-9]+$/i.exec(raw);
  if (match?.[1] === undefined) return null;
  return match[1].replace(/__/g, '.');
}

/** "inbox.reviewer-2" (a pool member) → "inbox.reviewer". */
function templateOfPoolMember(raw: string): string | null {
  const match = /^(.+)-\d+$/.exec(raw);
  return match?.[1] ?? null;
}

/** True when the raw identity names the operator's own mailbox. */
function isOperatorIdentity(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return lower === 'human' || lower === 'user';
}

export interface MailParty {
  /** What the list and thread show. */
  label: string;
  /** The internal identity, shown on hover; null when the label already is it. */
  title: string | null;
}

/**
 * How a mail sender or recipient reads: the operator mailbox ("human") as
 * "나", the city's automatic runs as "controller" (with a hint that it is not an agent), an agent by its name
 * without the pack prefix, anything else as before (formatMailSender).
 */
export function resolveMailParty(raw: string, book: AgentNameBook): MailParty {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { label: trimmed, title: null };
  if (isOperatorIdentity(trimmed)) return { label: MAIL.operatorRecipient, title: trimmed };
  if (trimmed === CONTROLLER_MAIL_SENDER) return { label: MAIL.controllerSender, title: MAIL.controllerHint };
  const lower = trimmed.toLowerCase();
  for (const key of [lower, templateOfSessionName(lower), templateOfPoolMember(lower)]) {
    if (key === null) continue;
    const agent = book.get(key);
    if (agent === undefined) continue;
    // Hover shows the full template; a session id or member name rides along.
    const title =
      lower === agent.template.toLowerCase() ? agent.template : `${agent.template} (${trimmed})`;
    return { label: agent.label, title: title === agent.label ? null : title };
  }
  const label = formatMailSender(trimmed);
  return { label, title: label === trimmed ? null : trimmed };
}

/** True when a mail identity looks like a session the book has not seen yet. */
export function isUnknownSessionIdentity(raw: string, book: AgentNameBook): boolean {
  const lower = raw.trim().toLowerCase();
  if (!/-wisp-[a-z0-9]+$/.test(lower)) return false;
  if (book.has(lower)) return false;
  const template = templateOfSessionName(lower);
  return template === null || !book.has(template);
}
