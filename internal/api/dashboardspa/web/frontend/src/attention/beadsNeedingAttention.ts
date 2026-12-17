import type { Bead } from 'gas-city-dashboard-shared/pc-supervisor';
import { sessionStateLabel } from '../lib/ko/common';
import { ATTENTION } from '../lib/ko/attention';
import { elapsedSince, formatElapsed, formatElapsedFine } from './elapsed';
import { waitReasonOf, type WaitKind, type WaitReason } from './waitReason';

// How a workflow-backed card is read (plasma: a request card, its workflow
// root and a parent card carry no assignee of their own — the engine created
// the root, and the work happens on the step cards under it / the child
// cards). Judging such a card by its own empty assignee painted every live
// request "stalled · no assignee" and listed each request twice (request card
// + root). So these cards are judged by their step/child cards instead:
//   1. a hold / waiting marker on the card, its root or a step, or a step tied
//      to an unanswered mail → waiting (named before stalled, as below);
//   2. a step with a live, recently active assignee → being worked, not attention;
//   3. an in-progress step whose assignee is gone → stalled at that step;
//   4. a ready (unblocked) step nobody took for over STALLED_INACTIVITY_MS →
//      stalled at that step · no assignee;
//   5. otherwise every step waits on another step — dependency queuing, which
//      this selector never counts (see the header below).
// A workflow root never gets a row of its own while a request card points at
// it (`inbox.workflow`): the request card is the one line.
const REQUEST_WORKFLOW_META_KEY = 'inbox.workflow';
const KIND_META_KEY = 'pc.kind';
const ROOT_META_KEY = 'pc.root_bead_id';
const WORKFLOW_KIND = 'workflow';
// Step kinds that are containers / documents, never claimed by a worker: a
// spec card holds a step's text, a scope card groups an iteration. They sit
// open (unassigned) for the whole run, so they say nothing about a stall.
const CONTAINER_STEP_KINDS: ReadonlySet<string> = new Set(['spec', 'scope']);
// Row titles carry the card title next to the id; long request texts are cut.
const ROW_TITLE_MAX_CHARS = 30;

// plasmacity-dashboard-2j8e.3: the single selector behind the Beads nav badge AND
// the /beads "Needs you" section. It counts beads that genuinely need the
// operator — ready-unclaimed work, abnormally-blocked (escalated /
// help-requested) beads, stalled in-progress work, and work waiting on a named
// human — and EXCLUDES plain dependency-blocked beads. bd defines `blocked` as
// "blocked by a dependency": a bead waiting on its blocker is
// working-as-intended queuing, not attention. The badge (registry
// deriveBeadsAttention) and the page both read this projection, so the nav
// count and the page count cannot disagree — the parity contract the Runs badge
// established (selectBlockedRuns, plasmacity-dashboard-2j8e.2).
//
// Inputs arrive from separate reads with different filtering:
//  - `beads` is the general engineering-bead list. The dashboard's bead reads
//    drop `pc:`-labelled bookkeeping beads, so escalations never appear here.
//  - `escalations` is the dedicated open-`pc:escalation` queue (the marker the
//    prior `pc dashboard` escalations panel keyed on), fetched separately so the
//    pc:-label filter does not hide it — the same shape as the mayor-decision
//    queue.
//  - `sessions` is the city session list, used to decide whether an
//    in-progress bead's assignee is still alive. Optional: when the session
//    read failed, session-dependent stall checks are skipped rather than
//    marking every in-progress bead stalled during a sessions outage.

// Aging for ready-unclaimed work: a just-filed open bead is normal churn, not
// attention. It enters the badge as `watch` once it has sat unclaimed past the
// watch window, and escalates to `attention` once it is genuinely stale.
const READY_UNCLAIMED_WATCH_MS = 24 * 60 * 60 * 1000;
const READY_UNCLAIMED_STALE_MS = 72 * 60 * 60 * 1000;

// Stalled: an in-progress bead whose assignee shows no sign of life for this
// long. Matches the operator intuition that an agent quiet for an hour mid-task
// has lost its session, not paused for thought.
const STALLED_INACTIVITY_MS = 60 * 60 * 1000;

// Waiting-on-human: a checkpoint hold is expected to clear within a working
// beat; past this it escalates from `watch` to `attention` so a founder gate
// nobody answered stops being invisible.
const WAITING_ATTENTION_MS = 2 * 60 * 60 * 1000;

// Session states that count as "the assignee is alive". Anything else —
// drained, dead, error, unknown — means the session cannot be doing the work.
const LIVE_SESSION_STATES: ReadonlySet<string> = new Set([
  'active',
  'awake',
  'creating',
  'start-pending',
  'draining',
]);

// The supervisor `state` field is free-form with no enum upstream, so the
// sibling reader (shared/src/agents/needsYou.ts) matches it case-insensitively.
// Normalize the same way here, or an `Active` spelling reads as not-live and
// paints a healthy worker stalled.
function isLiveSession(state: string): boolean {
  return LIVE_SESSION_STATES.has(state.trim().toLowerCase());
}

// The pc metadata markers a worker (or the mayor) stamps on a bead that is
// parked on a human checkpoint. `pc.waiting_on` names the human directly; the
// hold/gate text often carries the name in a parenthetical ("founder design
// review (Taylor+Afik)").
const WAITING_META_KEYS = ['pc.checkpoint_hold', 'pc.founder_gate'] as const;
const WAITING_CHECKPOINT_VALUE = 'awaiting-human';
const WAITING_WHO_META_KEY = 'pc.waiting_on';
const HOLD_LABEL_PREFIX = 'hold:';

// The two canonical `hold:<value>` label values, mirrored from
// internal/beadmeta/hold_labels.go (HoldMayorLabel / HoldExternalLabel).
// engdocs/contributors/hold-label-conventions.md is the shared definition:
// these are the ONLY sanctioned hold values — "the required next actor is the
// mayor" and "the required next actor or condition is outside this bd
// instance" — and neither carries a parenthetical, so without an explicit
// mapping both fall through to the generic "human" and lose the actor this
// chip exists to name. Keep in sync with the Go constants.
const HOLD_MAYOR_LABEL = 'hold:mayor';
const HOLD_EXTERNAL_LABEL = 'hold:external';
const CANONICAL_HOLD_ACTORS: ReadonlyMap<string, string> = new Map([
  [HOLD_MAYOR_LABEL, 'mayor'],
  [HOLD_EXTERNAL_LABEL, ATTENTION.waitingExternal],
]);

// Where a live worker's activity shows up. In practice that is the session's
// own last_active: `pc.last_heartbeat_at` was retired as "a write nothing
// reads" (cmd/pc/cmd_bd.go rewriteBdHeartbeatArgs, dip-wdt5aq) when pc bd
// heartbeat was pointed at bd's native lease heartbeat instead, so nothing in
// the fleet stamps this key today. It stays a legacy fallback for beads still
// carrying it — not a live second signal.
const HEARTBEAT_META_KEY = 'pc.last_heartbeat_at';
const SESSION_ID_META_KEY = 'pc.session_id';

/**
 * Why a bead needs the operator. `escalated` is an abnormally-blocked bead that
 * raised the escalation marker (a help-request / escalation); `ready-unclaimed`
 * is open work nobody claimed; `stalled` is in-progress work whose assignee
 * shows no sign of life; `waiting-human` is work parked on a named human
 * checkpoint. Plain dependency-blocked is none of these — excluded.
 */
export type BeadAttentionReason = 'ready-unclaimed' | 'escalated' | 'stalled' | 'waiting-human';

/** The badge-driving severities — escalation acts now, stale unclaimed escalates. */
export type BeadAttentionSeverity = 'attention' | 'watch';

export interface BeadAttentionRow {
  beadId: string;
  reason: BeadAttentionReason;
  severity: BeadAttentionSeverity;
  /** The card title (cut to its first ROW_TITLE_MAX_CHARS characters), shown next to the id. */
  beadTitle: string;
  /** Operator-facing one-line context (why it is here). */
  summary: string;
  /** Movement timestamp used for ordering and aging. */
  updatedAt: string;
  /** Why a waiting row waits (waitReason.ts) and the question mail to open. */
  wait?: { kind: WaitKind; mailId?: string };
}

/**
 * The slice of a supervisor session the stall check reads. Structural so the
 * selector stays pure and testable without the full generated wire type.
 */
export interface BeadAttentionSession {
  id: string;
  session_name: string;
  alias?: string;
  state: string;
  last_active?: string;
}

export interface BeadAttentionInputs {
  /** The general engineering-bead list (pc:-labelled bookkeeping already dropped). */
  beads: readonly Bead[];
  /** The dedicated open-`pc:escalation` queue (help-request / escalation). */
  escalations: readonly Bead[];
  /** City sessions for liveness checks; omit when the session read failed. */
  sessions?: readonly BeadAttentionSession[];
  /**
   * Every fetched not-closed bead — workflow steps, child cards and mail
   * included (beadReads `context`). Lets a request card / workflow root /
   * parent card be judged by the step actually being worked. Omitted: those
   * cards fall back to the plain per-card check.
   */
  context?: readonly Bead[];
  /** `context` is the whole open set, so an unseen dependency is closed. */
  contextComplete?: boolean;
}

/** The step/child-card view of the city, indexed once per selection. */
export interface WorkflowContext {
  byId: ReadonlyMap<string, Bead>;
  stepsByRoot: ReadonlyMap<string, readonly Bead[]>;
  childrenByParent: ReadonlyMap<string, readonly Bead[]>;
  /** Workflow roots some request card points at (`inbox.workflow`). */
  rootsWithRequest: ReadonlySet<string>;
  complete: boolean;
}

/** Index the open beads for the workflow-aware checks. */
export function buildWorkflowContext(beads: readonly Bead[], complete: boolean): WorkflowContext {
  const byId = new Map<string, Bead>();
  const stepsByRoot = new Map<string, Bead[]>();
  const childrenByParent = new Map<string, Bead[]>();
  const rootsWithRequest = new Set<string>();
  const push = (map: Map<string, Bead[]>, key: string, bead: Bead) => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [bead]);
    else if (!list.includes(bead)) list.push(bead);
  };
  for (const bead of beads) {
    if (bead.status === 'closed') continue;
    byId.set(bead.id, bead);
    const root = metaValue(bead, ROOT_META_KEY);
    if (root !== undefined && root !== bead.id) push(stepsByRoot, root, bead);
    const workflow = metaValue(bead, REQUEST_WORKFLOW_META_KEY);
    if (workflow !== undefined) rootsWithRequest.add(workflow);
    const parent = bead.parent?.trim() ?? '';
    if (parent.length > 0 && parent !== bead.id) push(childrenByParent, parent, bead);
    for (const dep of bead.dependencies ?? []) {
      if (dep.type === 'parent-child' && dep.depends_on_id !== bead.id) {
        push(childrenByParent, dep.depends_on_id, bead);
      }
    }
  }
  return { byId, stepsByRoot, childrenByParent, rootsWithRequest, complete };
}

/**
 * Project the bead reads into the operator-actionable attention set. Pure and
 * deterministic given (inputs, nowMs) — the badge and the page read the same
 * output, so their counts agree by construction.
 */
export function selectBeadsNeedingAttention(
  inputs: BeadAttentionInputs,
  nowMs: number,
): BeadAttentionRow[] {
  const rows: BeadAttentionRow[] = [];
  for (const bead of inputs.escalations) {
    const row = escalatedRow(bead);
    if (row !== null) rows.push(row);
  }
  const context =
    inputs.context === undefined
      ? undefined
      : buildWorkflowContext(inputs.context, inputs.contextComplete === true);
  // waiting-human is checked first: a held bead may also be open+unassigned
  // (a gate bead) or look stalled (a parked worker), and the operator-facing
  // fact in every such case is WHO it waits on.
  for (const bead of inputs.beads) {
    // The request card is the one line for its workflow.
    if (context !== undefined && isWorkflowRoot(bead) && context.rootsWithRequest.has(bead.id)) {
      continue;
    }
    const row =
      waitingHumanRow(bead, nowMs, context) ??
      readyUnclaimedRow(bead, nowMs) ??
      progressRow(bead, inputs.sessions, context, nowMs);
    if (row !== null) rows.push(row);
  }
  return rows;
}

/**
 * The one attention row for a single card (or null), with the same rules the
 * badge uses — for the cards tab's request list, which classifies request
 * cards one at a time against an already indexed context.
 */
export function beadAttentionRow(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  context: WorkflowContext | undefined,
  nowMs: number,
): BeadAttentionRow | null {
  return (
    waitingHumanRow(bead, nowMs, context) ??
    readyUnclaimedRow(bead, nowMs) ??
    progressRow(bead, sessions, context, nowMs)
  );
}

// In-progress check: workflow-backed cards are read through their steps; a
// card with no step/child cards in view keeps the plain per-card check.
function progressRow(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  context: WorkflowContext | undefined,
  nowMs: number,
): BeadAttentionRow | null {
  const viaSteps = workflowRow(bead, sessions, context, nowMs);
  if (viaSteps !== undefined) return viaSteps;
  return stalledRow(bead, sessions, nowMs);
}

/**
 * The compact status note an in-progress board card carries under its title:
 * the waiting/stalled reason when one fires, otherwise `assignee · active Nm
 * ago`. Lives here so the card, the badge, and the "Needs you" panel read the
 * same rules — tuning a threshold changes all three together.
 */
export function inProgressCardNote(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  nowMs: number,
  context?: WorkflowContext,
): string | null {
  if (bead.status !== 'in_progress') return null;
  const waiting = waitingHumanRow(bead, nowMs, context);
  if (waiting !== null) return waiting.summary;
  const viaSteps = workflowRow(bead, sessions, context, nowMs);
  if (viaSteps !== undefined) {
    if (viaSteps !== null) return viaSteps.summary;
    const working = workingStepNote(bead, sessions, context, nowMs);
    if (working !== null) return working;
  } else {
    const stalled = stalledRow(bead, sessions, nowMs);
    if (stalled !== null) return stalled.summary;
  }
  const assignee = bead.assignee?.trim() ?? '';
  const activityMs = lastActivityElapsedMs(bead, resolveSession(bead, sessions), nowMs);
  if (activityMs === null) return assignee.length > 0 ? assignee : null;
  const phrase = ATTENTION.beadActiveAgo(formatElapsedFine(activityMs));
  return assignee.length > 0 ? `${assignee} · ${phrase}` : phrase;
}

// Escalated / help-requested: an open escalation bead is abnormal blocking —
// counted immediately, regardless of age. A resolved (closed) escalation is not.
function escalatedRow(bead: Bead): BeadAttentionRow | null {
  if (bead.status === 'closed') return null;
  return {
    beadId: bead.id,
    reason: 'escalated',
    severity: 'attention',
    beadTitle: rowTitle(bead),
    summary: ATTENTION.beadEscalated,
    updatedAt: bead.updated_at ?? bead.created_at,
  };
}

// Ready-unclaimed: open work with no assignee, aged past the watch window so
// normal churn does not inflate the badge. Plain dependency-blocked (bd
// `blocked` = "blocked by a dependency") and in-progress/closed work are not
// surfaced — only genuinely-claimable open beads.
function readyUnclaimedRow(bead: Bead, nowMs: number): BeadAttentionRow | null {
  if (bead.status !== 'open' || hasAssignee(bead)) return null;
  const ageMs = elapsedSince(bead.created_at, nowMs);
  if (ageMs === null || ageMs < READY_UNCLAIMED_WATCH_MS) return null;
  const stale = ageMs >= READY_UNCLAIMED_STALE_MS;
  return {
    beadId: bead.id,
    reason: 'ready-unclaimed',
    severity: stale ? 'attention' : 'watch',
    beadTitle: rowTitle(bead),
    summary: ATTENTION.beadOpenedAgo(formatElapsed(ageMs)),
    updatedAt: bead.created_at,
  };
}

// Waiting-on-human: the bead carries a checkpoint-hold / founder-gate marker.
// Named before stalled — a worker parked on a human gate is doing the right
// thing, and the operator-facing fact is WHO it waits on, not that the session
// went quiet. Waiting-since approximates as the bead's last movement
// (updated_at): the hold markers carry no timestamp of their own.
function waitingHumanRow(
  bead: Bead,
  nowMs: number,
  context?: WorkflowContext,
): BeadAttentionRow | null {
  if (bead.status === 'closed') return null;
  const holdText = waitingHoldText(bead);
  if (holdText === null) return null;
  const members = context === undefined ? [] : (workflowMembers(bead, context)?.members ?? []);
  const why = waitReasonOf(bead, members, context);
  if (why !== null) return classifiedWaitRow(bead, why, hasLabel(bead, HOLD_EXTERNAL_LABEL), nowMs);
  const waitMs = elapsedSince(bead.updated_at ?? bead.created_at, nowMs);
  const who = waitingOn(bead, holdText);
  // Minute resolution under an hour: a hold set 3 minutes ago must not read
  // "waiting 1 hour" (formatElapsed floors at one hour).
  const phrase =
    waitMs === null
      ? ATTENTION.beadWaitingOn(who)
      : ATTENTION.beadWaitingOnFor(who, formatElapsedFine(waitMs));
  // hold:external means the next actor or condition is outside this bd
  // instance by definition — there is nobody here to nag, so it stays `watch`
  // however long it waits. Escalating it would be pure operator noise.
  const escalates =
    waitMs !== null && waitMs >= WAITING_ATTENTION_MS && !hasLabel(bead, HOLD_EXTERNAL_LABEL);
  return {
    beadId: bead.id,
    reason: 'waiting-human',
    severity: escalates ? 'attention' : 'watch',
    beadTitle: rowTitle(bead),
    summary: phrase,
    updatedAt: bead.updated_at ?? bead.created_at,
  };
}

// Stalled: in-progress work whose assignee shows no sign of life — no assignee
// at all, no session resolving to the assignee, a session in a non-live state,
// or no activity (session last_active / bead heartbeat) for over an hour. When
// the session read failed (`sessions` undefined), only the no-assignee check
// runs: without session data we cannot distinguish "worker gone" from "worker
// alive but not heartbeating", so we do not guess — a sessions outage must not
// paint the board stalled.
function stalledRow(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  nowMs: number,
): BeadAttentionRow | null {
  if (bead.status !== 'in_progress') return null;
  const assignee = bead.assignee?.trim() ?? '';
  const detail = stalledDetail(bead, assignee, sessions, nowMs);
  if (detail === null) return null;
  return stalledRowWith(bead, detail, bead.updated_at ?? bead.created_at, nowMs);
}

function stalledRowWith(
  bead: Bead,
  detail: string,
  since: string,
  nowMs: number,
): BeadAttentionRow {
  const ageMs = elapsedSince(since, nowMs);
  const phrase =
    ageMs === null
      ? ATTENTION.beadStalled(detail)
      : ATTENTION.beadStalledFor(formatElapsedFine(ageMs), detail);
  return {
    beadId: bead.id,
    reason: 'stalled',
    severity: 'attention',
    beadTitle: rowTitle(bead),
    summary: phrase,
    updatedAt: since,
  };
}

// The workflow-aware check (see the note at the top). Returns undefined when
// the card has no step/child cards in view — the caller then keeps the plain
// per-card check — null when the steps show the work is moving or queued, or
// the waiting/stalled row read off the steps.
function workflowRow(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  context: WorkflowContext | undefined,
  nowMs: number,
): BeadAttentionRow | null | undefined {
  if (context === undefined || bead.status !== 'in_progress') return undefined;
  const work = workflowMembers(bead, context);
  if (work === undefined) return workflowEndedRow(bead, context, nowMs);
  const { root, members } = work;

  // 1. Waiting first: a marker on the root or a step, then a step tied to an
  //    unanswered mail. When the cards say WHY (waitReason.ts) the row says
  //    that; otherwise it keeps "who · how long".
  for (const holder of root === undefined ? members : [root, ...members]) {
    const holdText = waitingHoldText(holder);
    if (holdText === null) continue;
    const why = waitReasonOf(bead, members, context);
    if (why !== null) {
      return classifiedWaitRow(bead, why, hasLabel(holder, HOLD_EXTERNAL_LABEL), nowMs);
    }
    return waitingRowFor(
      bead,
      holder === root ? null : holder,
      waitingOn(holder, holdText),
      holder.updated_at ?? holder.created_at,
      hasLabel(holder, HOLD_EXTERNAL_LABEL),
      nowMs,
    );
  }
  for (const step of members) {
    const mail = pendingMailOf(step, context);
    if (mail === undefined) continue;
    const why = waitReasonOf(bead, members, context);
    if (why !== null) return classifiedWaitRow(bead, why, false, nowMs);
    return waitingRowFor(
      bead,
      step,
      ATTENTION.beadMailReplyFrom(mailRecipient(mail)),
      mail.created_at,
      false,
      nowMs,
    );
  }

  const actionable = members.filter(isActionableStep);
  // 2. Someone is on it: a step with a live, recently active assignee.
  if (actionable.some((step) => stepIsWorked(step, sessions, nowMs))) return null;

  // 3. A step was taken but its worker is gone.
  for (const step of actionable) {
    if (step.status !== 'in_progress') continue;
    const detail = stalledDetail(step, step.assignee?.trim() ?? '', sessions, nowMs);
    if (detail === null) continue;
    return stalledRowWith(
      bead,
      ATTENTION.beadStepDetail(stepName(step), detail),
      step.updated_at ?? step.created_at,
      nowMs,
    );
  }

  // 4. Ready steps nobody took. Only when the open set is complete: an unseen
  //    blocker is unknown, and guessing "closed" would raise false alarms.
  if (!context.complete) return null;
  const ready = actionable
    .filter((step) => step.status === 'open' && !hasAssignee(step) && isUnblocked(step, context))
    .sort((a, b) => movedAt(b) - movedAt(a));
  const latest = ready[0];
  if (latest === undefined) return null;
  const sinceRaw = latest.updated_at ?? latest.created_at;
  const idleMs = elapsedSince(sinceRaw, nowMs);
  if (idleMs === null || idleMs < STALLED_INACTIVITY_MS) return null;
  return stalledRowWith(bead, ATTENTION.beadStepNoAssignee(stepName(latest)), sinceRaw, nowMs);
}

// A request card whose workflow already closed (no open steps, no child
// cards) yet the card itself is still in progress: nobody will pick it up, so
// it is a real stall — named as such instead of the misleading "no assignee",
// and only after the card sat still past the stall window (the workflow's own
// wrap-up may close it moments later). Undefined = not this case.
function workflowEndedRow(
  bead: Bead,
  context: WorkflowContext,
  nowMs: number,
): BeadAttentionRow | null | undefined {
  const rootId = metaValue(bead, REQUEST_WORKFLOW_META_KEY);
  if (rootId === undefined || rootId === bead.id || isWorkflowRoot(bead)) return undefined;
  if (!context.complete || context.byId.has(rootId)) return undefined;
  const since = bead.updated_at ?? bead.created_at;
  const idleMs = elapsedSince(since, nowMs);
  if (idleMs === null || idleMs < STALLED_INACTIVITY_MS) return null;
  return stalledRowWith(bead, ATTENTION.beadWorkflowEnded, since, nowMs);
}

// The board note for a workflow-backed card that is moving: who works which
// step ("검증 단계 · <담당> · 3분 전 활동").
function workingStepNote(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  context: WorkflowContext | undefined,
  nowMs: number,
): string | null {
  if (context === undefined) return null;
  const work = workflowMembers(bead, context);
  if (work === undefined) return null;
  const step = work.members
    .filter(isActionableStep)
    .find((member) => stepIsWorked(member, sessions, nowMs));
  if (step === undefined) return null;
  const assignee = step.assignee?.trim() ?? '';
  const activityMs = lastActivityElapsedMs(step, resolveSession(step, sessions), nowMs);
  const who =
    activityMs === null
      ? assignee
      : `${assignee} · ${ATTENTION.beadActiveAgo(formatElapsedFine(activityMs))}`;
  return ATTENTION.beadStepDetail(stepName(step), who);
}

function waitingRowFor(
  bead: Bead,
  step: Bead | null,
  who: string,
  sinceRaw: string,
  external: boolean,
  nowMs: number,
): BeadAttentionRow {
  const waitMs = elapsedSince(sinceRaw, nowMs);
  let phrase: string;
  if (step === null) {
    phrase =
      waitMs === null
        ? ATTENTION.beadWaitingOn(who)
        : ATTENTION.beadWaitingOnFor(who, formatElapsedFine(waitMs));
  } else {
    phrase =
      waitMs === null
        ? ATTENTION.beadStepWaitingOn(stepName(step), who)
        : ATTENTION.beadStepWaitingOnFor(stepName(step), who, formatElapsedFine(waitMs));
  }
  const escalates = waitMs !== null && waitMs >= WAITING_ATTENTION_MS && !external;
  return {
    beadId: bead.id,
    reason: 'waiting-human',
    severity: escalates ? 'attention' : 'watch',
    beadTitle: rowTitle(bead),
    summary: phrase,
    updatedAt: sinceRaw,
  };
}

// A waiting row that says why (approve / decide / question / automatic wait /
// another card first): 「<분류> · <무엇> — <어디> · <N분째>」 plus the question
// mail to open. An automatic wait (timer / GitHub) never escalates — there is
// nothing for the operator to do — and neither does hold:external (above).
function classifiedWaitRow(
  bead: Bead,
  why: WaitReason,
  external: boolean,
  nowMs: number,
): BeadAttentionRow {
  const waitMs = elapsedSince(why.since, nowMs);
  const summary = ATTENTION.waitLine(
    ATTENTION.waitKind[why.kind] ?? ATTENTION.waitKind.other ?? '',
    waitWhat(why),
    why.step === undefined ? undefined : stepName(why.step),
    waitMs === null ? undefined : formatElapsedFine(waitMs),
  );
  const escalates =
    waitMs !== null && waitMs >= WAITING_ATTENTION_MS && !external && why.kind !== 'auto';
  return {
    beadId: bead.id,
    reason: 'waiting-human',
    severity: escalates ? 'attention' : 'watch',
    beadTitle: rowTitle(bead),
    summary,
    updatedAt: why.since,
    wait: { kind: why.kind, ...(why.mailId === undefined ? {} : { mailId: why.mailId }) },
  };
}

// What the wait is about, in plain words.
function waitWhat(why: WaitReason): string {
  switch (why.kind) {
    case 'auto':
      if (why.gateType === 'gh:pr') return ATTENTION.waitGatePr(why.gateTarget);
      if (why.gateType === 'gh:run') return ATTENTION.waitGateRun(why.gateTarget);
      return ATTENTION.waitGateTimer(why.gateTarget);
    case 'prereq':
      return ATTENTION.waitPrereq(why.prereqId);
    case 'approve':
    case 'decide':
    case 'question':
    case 'other':
      if (why.verdict !== undefined) return ATTENTION.waitVerdict[why.verdict] ?? why.verdict;
      return why.mailSubject ?? ATTENTION.beadMailReplyFrom(ATTENTION.waitingHuman);
  }
}

// The workflow root and the step/child cards that carry a card's work, or
// undefined when there are none in view (closed workflow, no children).
export function workflowMembers(
  bead: Bead,
  context: WorkflowContext,
): { root: Bead | undefined; members: Bead[] } | undefined {
  const rootId = isWorkflowRoot(bead) ? bead.id : metaValue(bead, REQUEST_WORKFLOW_META_KEY);
  const members: Bead[] = [];
  const seen = new Set<string>([bead.id]);
  const add = (list: readonly Bead[] | undefined) => {
    for (const member of list ?? []) {
      if (seen.has(member.id) || member.status === 'closed') continue;
      seen.add(member.id);
      members.push(member);
    }
  };
  let root: Bead | undefined;
  if (rootId !== undefined) {
    root = rootId === bead.id ? undefined : context.byId.get(rootId);
    add(context.stepsByRoot.get(rootId));
  }
  add(context.childrenByParent.get(bead.id));
  if (members.length === 0) return undefined;
  return { root, members };
}

function isWorkflowRoot(bead: Bead): boolean {
  return metaValue(bead, KIND_META_KEY) === WORKFLOW_KIND;
}

// A step a worker (or the control dispatcher) claims and runs — not a spec /
// scope container that stays open and unassigned for the whole run.
function isActionableStep(step: Bead): boolean {
  const kind = metaValue(step, KIND_META_KEY);
  return kind === undefined || (!CONTAINER_STEP_KINDS.has(kind) && kind !== WORKFLOW_KIND);
}

// The step has an assignee whose session is alive and recently active. With no
// session data, an assigned step counts as worked — a sessions outage must
// not paint the board stalled (same rule as stalledDetail).
function stepIsWorked(
  step: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
  nowMs: number,
): boolean {
  if (step.status !== 'in_progress' && step.status !== 'open') return false;
  const assignee = step.assignee?.trim() ?? '';
  if (assignee.length === 0) return false;
  return stalledDetail(step, assignee, sessions, nowMs) === null;
}

// Every `blocks` dependency is closed (absent from the complete open set).
function isUnblocked(step: Bead, context: WorkflowContext): boolean {
  return (step.dependencies ?? []).every(
    (dep) => dep.type !== 'blocks' || !context.byId.has(dep.depends_on_id),
  );
}

// An open mail the step is blocked on, or names in its metadata — the step
// asked a person and is parked until the reply archives the mail.
function pendingMailOf(step: Bead, context: WorkflowContext): Bead | undefined {
  const candidates = [
    ...(step.dependencies ?? [])
      .filter((dep) => dep.type === 'blocks')
      .map((dep) => dep.depends_on_id),
    ...Object.values(step.metadata ?? {}),
  ];
  for (const id of candidates) {
    const mail = context.byId.get(id.trim());
    if (mail !== undefined && mail.issue_type === 'message' && mail.status !== 'closed') {
      return mail;
    }
  }
  return undefined;
}

function mailRecipient(mail: Bead): string {
  const to = mail.assignee?.trim() ?? '';
  return to.length === 0 || to === 'human' ? ATTENTION.waitingHuman : to;
}

// Where the work stands: "<step title> 단계" for a workflow step, "하위 카드 <id>"
// for a child card.
function stepName(step: Bead): string {
  if (metaValue(step, ROOT_META_KEY) === undefined) return ATTENTION.beadChildLabel(step.id);
  return ATTENTION.beadStepLabel(step.title.trim());
}

function movedAt(bead: Bead): number {
  const ms = Date.parse(bead.updated_at ?? bead.created_at);
  return Number.isFinite(ms) ? ms : 0;
}

function metaValue(bead: Bead, key: string): string | undefined {
  const value = bead.metadata?.[key]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

// The card title for the row, cut by characters (not bytes) to keep Korean
// text whole.
function rowTitle(bead: Bead): string {
  const title = bead.title.replace(/\s+/g, ' ').trim();
  const chars = Array.from(title);
  if (chars.length <= ROW_TITLE_MAX_CHARS) return title;
  return `${chars.slice(0, ROW_TITLE_MAX_CHARS).join('').trimEnd()}…`;
}

function stalledDetail(
  bead: Bead,
  assignee: string,
  sessions: readonly BeadAttentionSession[] | undefined,
  nowMs: number,
): string | null {
  if (assignee.length === 0) return ATTENTION.beadNoAssignee;
  if (sessions === undefined) return null;
  const session = resolveSession(bead, sessions);
  if (session === undefined) {
    return ATTENTION.beadNoLiveSession(assignee);
  }
  const state = session.state.trim();
  if (!isLiveSession(state)) {
    // A closed session decodes to the empty state — "closed beads have no
    // runtime state" (internal/session/info_codec.go) — so name that case
    // instead of rendering the dangling "stalled 3h — session ".
    return state.length === 0
      ? ATTENTION.beadSessionEnded
      : ATTENTION.beadSessionState(sessionStateLabel(state));
  }
  const activityMs = lastActivityElapsedMs(bead, session, nowMs);
  if (activityMs !== null && activityMs >= STALLED_INACTIVITY_MS) {
    return ATTENTION.beadNoActivityFor(formatElapsedFine(activityMs));
  }
  return null;
}

// The assignee names a concrete session (session_name), sometimes an alias or
// a bare session id; `pc.session_id` on the bead pins the exact session when
// stamped. Among candidates a LIVE one wins — a recycled session name or a
// stale pinned id must not hide a worker that is genuinely alive under
// another identity of the same bead.
function resolveSession(
  bead: Bead,
  sessions: readonly BeadAttentionSession[] | undefined,
): BeadAttentionSession | undefined {
  if (sessions === undefined) return undefined;
  const assignee = bead.assignee?.trim() ?? '';
  const sessionId = bead.metadata?.[SESSION_ID_META_KEY];
  const candidates = sessions.filter(
    (session) =>
      (sessionId !== undefined && session.id === sessionId) ||
      (assignee.length > 0 &&
        (session.session_name === assignee ||
          session.alias === assignee ||
          session.id === assignee)),
  );
  if (candidates.length === 0) return undefined;
  return candidates.find((session) => isLiveSession(session.state)) ?? candidates[0];
}

// Freshest sign of life: session last_active vs the legacy bead heartbeat (see
// HEARTBEAT_META_KEY — nothing writes it today). Null when neither is known —
// unknown is not stale, so the retired key simply drops out of the Math.min.
function lastActivityElapsedMs(
  bead: Bead,
  session: BeadAttentionSession | undefined,
  nowMs: number,
): number | null {
  const candidates = [
    elapsedSince(session?.last_active, nowMs),
    elapsedSince(bead.metadata?.[HEARTBEAT_META_KEY], nowMs),
  ].filter((value): value is number => value !== null);
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

function waitingHoldText(bead: Bead): string | null {
  for (const key of WAITING_META_KEYS) {
    const value = bead.metadata?.[key];
    if (value !== undefined && value.trim().length > 0) return value;
  }
  if (bead.metadata?.['pc.checkpoint'] === WAITING_CHECKPOINT_VALUE)
    return WAITING_CHECKPOINT_VALUE;
  const holdLabel = (bead.labels ?? []).find((label) => label.startsWith(HOLD_LABEL_PREFIX));
  if (holdLabel !== undefined) return holdLabel.slice(HOLD_LABEL_PREFIX.length);
  return null;
}

// WHO the bead waits on — the whole point of the chip (mayor design check,
// gp-6xd): `pc.waiting_on` when stamped, else one of the two canonical hold
// labels, else the parenthetical in the hold text ("founder design review
// (Taylor+Afik)" → "Taylor+Afik"), else "human". The canonical labels carry no
// parenthetical, so they must be mapped explicitly or the most common real
// input renders as the actorless "waiting on human".
function waitingOn(bead: Bead, holdText: string): string {
  const stamped = bead.metadata?.[WAITING_WHO_META_KEY]?.trim();
  if (stamped !== undefined && stamped.length > 0) return stamped;
  const canonical = canonicalHoldActor(bead);
  if (canonical !== undefined) return canonical;
  const parenthetical = /\(([^)]+)\)/.exec(holdText);
  const inner = parenthetical?.[1]?.trim();
  if (inner !== undefined && inner.length > 0) return inner;
  return ATTENTION.waitingHuman;
}

// The actor named by a canonical hold label, or undefined for an ad hoc
// `hold:<something>` value that is not part of the sanctioned taxonomy.
function canonicalHoldActor(bead: Bead): string | undefined {
  for (const label of bead.labels ?? []) {
    const actor = CANONICAL_HOLD_ACTORS.get(label.trim());
    if (actor !== undefined) return actor;
  }
  return undefined;
}

function hasLabel(bead: Bead, wanted: string): boolean {
  return (bead.labels ?? []).some((label) => label.trim() === wanted);
}

function hasAssignee(bead: Bead): boolean {
  return bead.assignee !== undefined && bead.assignee.trim().length > 0;
}
