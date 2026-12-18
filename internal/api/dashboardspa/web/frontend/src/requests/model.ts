// The cards tab, read by request (plasma 2026-12-17 22:39, 시안 cardtab3/4).
//
// A request card is a card a person filed (입구 창 etc.): a task with no
// `pc.root_bead_id`, not a workflow root, carrying `intake.source` or
// `inbox.workflow`. Its work runs on workflow runs (GET /workflow-rules
// `cards`, one per run: every step bead with status · attempt · verdict ·
// outcome · updated_at), and on child cards (`<request>.1`) that may have
// their own runs.
//
// Everything here is pure: the page hands in the board read (open cards +
// context), the run list and, for an expanded request, the run snapshots.
//
//  - classifyRequest: blocked on me (the wait classifier waitReasonOf says a
//    person must answer) / blocked on a system problem (stalled step, run that
//    failed or ended while the request stays open) / moving / done.
//  - laneStrip: the 7-lane step strip (접수·조사·기획·구현·검증·리뷰·반영·정리).
//  - buildPath: 「지나온 길」 — the request's steps in time order, attempts of
//    검증·리뷰 grouped, skipped steps folded, engine cards left out.

import type {
  Bead,
  WorkflowBeadResponse,
  WorkflowCard,
  WorkflowCardStep,
  WorkflowRuleStep,
  WorkflowRulesResponse,
} from 'gas-city-dashboard-shared/pc-supervisor';
import {
  beadAttentionRow,
  workflowMembers,
  type BeadAttentionRow,
  type BeadAttentionSession,
  type WorkflowContext,
} from '../attention/beadsNeedingAttention';
import { elapsedSince, formatElapsedFine } from '../attention/elapsed';
import { waitReasonOf, type WaitKind, type WaitReason } from '../attention/waitReason';
import { ATTENTION } from '../lib/ko/attention';
import { REQUESTS } from '../lib/ko/requests';
import { parseRuleList, type RuleList } from '../workflowRules/model';

// ── lanes ───────────────────────────────────────────────────────────────────

export const LANE_COUNT = 7;
const LANE_DONE_IDX = 6;
const VR_LANE = 4;
export type LaneState = 'done' | 'skip' | 'now' | 'wait' | 'fail' | 'todo';

const PHASE_LANE: Readonly<Record<string, number>> = {
  접수: 0,
  조사: 1,
  기획: 2,
  구현: 3,
  검증: 4,
  리뷰: 4,
  '검증·리뷰': 4,
  반영: 5,
  정리: 6,
  뒷정리: 6,
};

// Used when the formula steps are not in the response (rules pack inbox-card ids).
const FALLBACK_STEP_LANE: Readonly<Record<string, number>> = {
  intake: 0,
  'intake-work': 0,
  investigate: 1,
  'investigate-work': 1,
  plan: 2,
  'plan-work': 2,
  'plan-side': 2,
  implement: 3,
  'implement-work': 3,
  'implement-side': 3,
  'vr-loop': 4,
  fix: 4,
  'vr-side': 4,
  verify: 4,
  review: 4,
  'merge-hotfix': 5,
  'merge-dev': 5,
  release: 5,
  'prod-check': 5,
  'prod-check-work': 5,
  cleanup: 6,
};
const FALLBACK_CHECK_STEPS: ReadonlySet<string> = new Set([
  'intake',
  'investigate',
  'plan',
  'implement',
  'vr-loop',
  'prod-check',
]);

type StepDef = WorkflowRuleStep & { parent?: string; target?: string };

function stepDef(steps: readonly WorkflowRuleStep[], id: string): StepDef | undefined {
  return steps.find((s) => s.id === id) as StepDef | undefined;
}

/** Which of the 7 lanes an authored step belongs to (-1: none, e.g. the card scope). */
export function stepLane(stepId: string, steps: readonly WorkflowRuleStep[]): number {
  let def = stepDef(steps, stepId);
  if (def === undefined) return FALLBACK_STEP_LANE[stepId] ?? -1;
  if (def.kind === 'cleanup') return LANE_DONE_IDX;
  for (let guard = 0; def !== undefined && guard < 8; guard++) {
    const flow = def.metadata?.['rules.flow'];
    if (flow !== undefined) {
      const lane = PHASE_LANE[flow] ?? PHASE_LANE[flow.split('·')[0] ?? ''];
      if (lane !== undefined) return lane;
    }
    if (def.parent === undefined) break;
    def = stepDef(steps, def.parent);
  }
  const phase = stepDef(steps, stepId)?.metadata?.['rules.phase'];
  if (phase !== undefined && PHASE_LANE[phase] !== undefined) return PHASE_LANE[phase] as number;
  return FALLBACK_STEP_LANE[stepId] ?? -1;
}

/** A step a worker does (task / cleanup), not a check loop, scope or spec card. */
export function isWorkStep(stepId: string, steps: readonly WorkflowRuleStep[]): boolean {
  const def = stepDef(steps, stepId);
  if (def === undefined) {
    return FALLBACK_STEP_LANE[stepId] !== undefined && !FALLBACK_CHECK_STEPS.has(stepId);
  }
  return def.kind === 'task' || def.kind === 'cleanup';
}

function helperOf(stepId: string, steps: readonly WorkflowRuleStep[]): string | undefined {
  const helper = stepDef(steps, stepId)?.metadata?.['inbox.helper'];
  if (helper !== undefined && helper !== '') return helper;
  if (stepId === 'fix') return 'fix';
  if (stepId.endsWith('-side')) return 'side';
  return undefined;
}

function isFailOutcome(outcome: string | undefined): boolean {
  return outcome === 'fail' || outcome === 'failed';
}

// ── runs ────────────────────────────────────────────────────────────────────

/** One workflow run with the formula it ran (steps + rule list). */
export interface RunInfo {
  card: WorkflowCard;
  steps: readonly WorkflowRuleStep[];
  rules: RuleList | null;
}

/** Every run in a GET /workflow-rules read, with its formula's steps and rule list. */
export function runInfosOf(data: WorkflowRulesResponse | undefined): RunInfo[] {
  const out: RunInfo[] = [];
  for (const f of data?.formulas ?? []) {
    const list = parseRuleList(f.rules);
    for (const card of f.cards ?? []) out.push({ card, steps: f.steps ?? [], rules: list });
  }
  return out;
}

/** "ca-wuy.1" → "ca-wuy": a child card's run belongs to its request. */
export function requestIdOf(cardId: string): string {
  const dot = cardId.indexOf('.');
  return dot < 0 ? cardId : cardId.slice(0, dot);
}

/** The runs of a request and its child cards, oldest first. */
export function runsOf(requestId: string, runs: readonly RunInfo[]): RunInfo[] {
  return runs
    .filter((r) => r.card.card !== undefined && requestIdOf(r.card.card) === requestId)
    .sort((a, b) => (a.card.started_at ?? '').localeCompare(b.card.started_at ?? ''));
}

/** The run that says where the request is: an open one, else the newest. */
export function currentRun(runs: readonly RunInfo[]): RunInfo | undefined {
  const open = runs.filter((r) => r.card.status !== 'closed');
  const pool = open.length > 0 ? open : runs;
  return pool[pool.length - 1];
}

/** The 7-lane strip for one run (no wait/fail overlay). */
export function laneStrip(run: RunInfo | undefined): LaneState[] {
  const states: LaneState[] = Array.from({ length: LANE_COUNT }, () => 'todo');
  if (run === undefined) return states;
  const byLane: WorkflowCardStep[][] = Array.from({ length: LANE_COUNT }, () => []);
  for (const entry of run.card.steps ?? []) {
    const lane = stepLane(entry.step, run.steps);
    if (lane >= 0) byLane[lane]?.push(entry);
  }
  byLane.forEach((entries, lane) => {
    if (entries.length === 0) return;
    const closed = entries.filter((e) => e.status === 'closed');
    // A check loop that gave up. A failed attempt inside a loop that went on is not this.
    if (entries.some((e) => isFailOutcome(e.outcome) && !isWorkStep(e.step, run.steps))) {
      states[lane] = 'fail';
    } else if (closed.length === entries.length) {
      states[lane] = closed.every((e) => e.outcome === 'skipped') ? 'skip' : 'done';
    } else if (
      closed.some((e) => e.outcome !== 'skipped') ||
      entries.some((e) => e.status === 'in_progress')
    ) {
      states[lane] = 'now';
    }
  });
  if (run.card.status !== 'closed' && !states.includes('now')) {
    const first = states.findIndex((s) => s === 'todo');
    if (first >= 0) states[first] = 'now';
  }
  return states;
}

// ── 메일 상세의 「진행 단계」 한 줄 ─────────────────────────────────────────

export type MailProgressState = 'done' | 'skip' | 'now' | 'todo';

export interface MailProgressDot {
  /** Lane name (접수 · 조사 · … · 정리). */
  name: string;
  state: MailProgressState;
  /** How many rounds this lane ran, when 2 or more (shown in the dot). */
  rounds?: number;
  /** One word under the dot (「2회차 통과」, 「멈춤」). */
  note?: string;
  /** The run stopped here (a check loop gave up). */
  stopped?: boolean;
}

export interface MailProgress {
  /** The request card the line opens in the cards tab. */
  requestId: string;
  dots: MailProgressDot[];
}

/** The run a card id in a mail points at: a step bead, a run root, the card, else the request's runs. */
function runForCardId(id: string, runs: readonly RunInfo[]): RunInfo | undefined {
  const exact = runs.filter(
    (r) =>
      r.card.root === id || r.card.card === id || (r.card.steps ?? []).some((s) => s.bead === id),
  );
  if (exact.length > 0) return currentRun(exact);
  return currentRun(runsOf(requestIdOf(id), runs));
}

/** The most rounds any work step of each lane ran (verify/review rounds, retried steps). */
function laneRounds(run: RunInfo): number[] {
  const rounds = Array.from({ length: LANE_COUNT }, () => 0);
  for (const entry of run.card.steps ?? []) {
    if (entry.outcome === 'skipped' || entry.attempt === undefined) continue;
    if (!isWorkStep(entry.step, run.steps) || helperOf(entry.step, run.steps) !== undefined) {
      continue;
    }
    const lane = stepLane(entry.step, run.steps);
    if (lane < 0) continue;
    rounds[lane] = Math.max(rounds[lane] ?? 0, Number(entry.attempt));
  }
  return rounds;
}

/**
 * 「진행 단계」 for a mail: the first card id in the mail (subject first) that
 * belongs to a workflow run gives the run; its 7 lanes read 지난(파랑) ·
 * 건너뜀(점선) · 지금(자주) · 아직(회색). A lane that ran twice or more carries
 * the round count. null when no id in the mail belongs to a run.
 */
export function mailProgress(
  cardIds: readonly string[],
  runs: readonly RunInfo[],
): MailProgress | null {
  for (const id of cardIds) {
    const run = runForCardId(id, runs);
    if (run === undefined || run.card.card === undefined) continue;
    const strip = laneStrip(run);
    const rounds = laneRounds(run);
    const dots = strip.map((state, lane): MailProgressDot => {
      const name = REQUESTS.lanes[lane] ?? '';
      const n = rounds[lane] ?? 0;
      const many = n >= 2 ? { rounds: n } : {};
      switch (state) {
        case 'fail':
          return {
            name,
            state: 'now',
            stopped: true,
            ...many,
            note: n >= 2 ? REQUESTS.mailRoundStopped(n) : REQUESTS.mailStopped,
          };
        case 'now':
        case 'wait':
          return {
            name,
            state: 'now',
            ...many,
            ...(n >= 2 ? { note: REQUESTS.mailRound(n) } : {}),
          };
        case 'done':
          return {
            name,
            state: 'done',
            ...many,
            ...(n >= 2
              ? { note: lane === VR_LANE ? REQUESTS.mailRoundPassed(n) : REQUESTS.mailRound(n) }
              : {}),
          };
        case 'skip':
        case 'todo':
          return { name, state };
      }
    });
    return { requestId: requestIdOf(run.card.card), dots };
  }
  return null;
}

function firstLaneWith(strip: readonly LaneState[], ...wanted: LaneState[]): number {
  return strip.findIndex((s) => wanted.includes(s));
}

// ── titles ──────────────────────────────────────────────────────────────────

function meta(bead: Bead | undefined, key: string): string | undefined {
  const value = bead?.metadata?.[key]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

/** The request text without the intake desk's header line. */
export function requestText(bead: Bead | undefined): string {
  const lines = (bead?.description ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const body = lines.filter((l, i) => !(i === 0 && /넣은 요청$/.test(l)));
  return (body[0] ?? bead?.title.trim() ?? '').replace(/https?:\/\/\S+/g, (url) =>
    REQUESTS.linkWord(linkLabel(url)),
  );
}

function linkLabel(url: string): string {
  try {
    const host = new URL(url.replace(/…$/, '')).hostname;
    if (/(^|\.)slack\.com$/.test(host)) return REQUESTS.linkTitle.slack ?? host;
    if (/(^|\.)github\.com$/.test(host)) return REQUESTS.linkTitle.github ?? host;
    return host;
  } catch {
    return REQUESTS.linkTitle.other ?? '';
  }
}

/**
 * The title as the operator reads it. A title that is only a link (the intake
 * desk keeps the request's first line until the mayor names it) reads
 * 「Slack 글 · <the words after the link>」 or 「Slack 글 · …」.
 */
export function displayTitle(title: string, description?: string): string {
  const t = title.replace(/\s+/g, ' ').trim();
  const m = /^(https?:\/\/\S+)/.exec(t);
  if (m === null) return t;
  const raw = m[1] ?? '';
  const url = raw.replace(/…$/, '');
  let rest = t.slice(raw.length).trim();
  if (rest.length === 0 && description !== undefined) {
    for (const line of description.split('\n')) {
      const at = line.indexOf(url);
      if (at < 0) continue;
      const after = line
        .slice(at + url.length)
        .replace(/^\S*/, '')
        .trim();
      if (after.length > 0) {
        rest = after;
        break;
      }
    }
  }
  let label = REQUESTS.linkTitle.other ?? '';
  try {
    const host = new URL(url).hostname;
    if (/(^|\.)slack\.com$/.test(host)) label = REQUESTS.linkTitle.slack ?? label;
    else if (/(^|\.)github\.com$/.test(host)) {
      const pr = /github\.com\/([^/]+\/[^/]+)\/(?:pull|issues)\/(\d+)/.exec(url);
      label = pr === null ? (REQUESTS.linkTitle.github ?? label) : `${pr[1]}#${pr[2]}`;
    } else label = host;
  } catch {
    // keep the generic word
  }
  return `${label} · ${rest.length > 0 ? cutChars(rest, 40) : '…'}`;
}

function cutChars(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  if (chars.length <= max) return chars.join('');
  return `${chars.slice(0, max).join('').trimEnd()}…`;
}

/** "https://github.com/o/stretta-web/pull/681" → "stretta-web PR #681". */
export function prShort(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const m = /github\.com\/[^/\s]+\/([^/\s]+)\/pull\/(\d+)/.exec(url);
  return m === null ? undefined : `${m[1]} PR #${m[2]}`;
}

// ── request cards ───────────────────────────────────────────────────────────

const REQUEST_TYPES: ReadonlySet<string> = new Set(['task', 'feature', 'bug', 'chore']);

/** A card a person filed: see the header. Child cards (`<request>.1`) are not requests. */
export function isRequestCard(bead: Bead): boolean {
  if (!REQUEST_TYPES.has(bead.issue_type)) return false;
  if (meta(bead, 'pc.root_bead_id') !== undefined) return false;
  if (meta(bead, 'pc.kind') === 'workflow') return false;
  if ((bead.parent?.trim() ?? '') !== '' || bead.id.includes('.')) return false;
  return meta(bead, 'intake.source') !== undefined || meta(bead, 'inbox.workflow') !== undefined;
}

// ── classification ──────────────────────────────────────────────────────────

export type RequestGroup = 'blocked' | 'moving' | 'done';
/** The row mark: orange ring (me) · plum square (system) · blue dot (done) · grey (dup). */
export type RequestMark = 'me' | 'system' | 'moving' | 'done' | 'dup';

export interface RequestView {
  id: string;
  title: string;
  /** Child card ids shown next to the id ("ca-wuy › ca-wuy.1"). */
  childIds: string[];
  group: RequestGroup;
  mark: RequestMark;
  /** Bold lead word(s) of the why line ("승인 기다림", "시스템 문제"); '' for none. */
  lead: string;
  /** The rest of the why line. */
  why: string;
  strip: LaneState[];
  /** The lane the request is stuck on (-1: none). */
  lane: number;
  /** The step bead the request waits on, when known (the path marks it). */
  waitStepId?: string;
  waitKind?: WaitKind;
  mailId?: string;
  /** For ordering: when the wait / problem started, or when it ended. */
  since: string;
  runs: RunInfo[];
  bead?: Bead;
}

const PERSON_KINDS: ReadonlySet<WaitKind> = new Set(['approve', 'decide', 'question', 'other']);

export interface ClassifyInput {
  context: WorkflowContext | undefined;
  sessions: readonly BeadAttentionSession[] | undefined;
  nowMs: number;
  runs: readonly RunInfo[];
}

/** Which lane a waiting step / child card sits on. */
function laneOfBead(
  beadId: string | undefined,
  runs: readonly RunInfo[],
  strip: readonly LaneState[],
): number {
  if (beadId !== undefined) {
    for (const run of runs) {
      const entry = (run.card.steps ?? []).find((e) => e.bead === beadId);
      if (entry !== undefined) {
        const lane = stepLane(entry.step, run.steps);
        if (lane >= 0) return lane;
      }
    }
    // A child card: where its own newest run is.
    const run = currentRun(runs.filter((r) => r.card.card === beadId));
    if (run !== undefined) {
      const lane = firstLaneWith(laneStrip(run), 'fail', 'now');
      if (lane >= 0) return lane;
    }
  }
  const lane = firstLaneWith(strip, 'fail', 'now');
  return lane >= 0 ? lane : firstLaneWith(strip, 'todo');
}

/** "접수(중복·…)" → "접수"; "구현·PR 등록" → "구현"; "뒷정리" → "정리". */
export function shortTitle(title: string): string {
  let t = title.replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (t === '뒷정리') t = '정리';
  for (const lane of REQUESTS.lanes) {
    if (t.startsWith(`${lane}·`)) return lane;
  }
  return t;
}

function stepWhere(why: WaitReason, lane: number): string {
  const step = why.step;
  if (step !== undefined && meta(step, 'pc.root_bead_id') !== undefined) {
    return shortTitle(step.title);
  }
  return lane >= 0 ? (REQUESTS.lanes[lane] ?? '') : '';
}

function waitWhat(why: WaitReason, request: Bead): string {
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
    case 'other': {
      const words =
        (why.verdict === undefined
          ? undefined
          : (ATTENTION.waitVerdict[why.verdict] ?? why.verdict)) ??
        why.mailSubject ??
        '';
      const pr = prShort(meta(request, 'evidence.pr'));
      if (pr !== undefined && why.kind === 'approve') {
        return words.length > 0 ? `${pr} ${words}` : pr;
      }
      return words;
    }
  }
}

function ageWords(since: string, nowMs: number): string | undefined {
  const ms = elapsedSince(since, nowMs);
  return ms === null ? undefined : REQUESTS.ageFor(formatElapsedFine(ms));
}

function joinWhy(...parts: Array<string | undefined>): string {
  return parts.filter((p): p is string => p !== undefined && p.length > 0).join(' · ');
}

function whereWhat(where: string, what: string): string {
  if (where.length > 0 && what.length > 0) return `${where} — ${what}`;
  return where.length > 0 ? where : what;
}

/** Classify one open request card (see the header for the order). */
export function classifyRequest(request: Bead, input: ClassifyInput): RequestView {
  const { context, sessions, nowMs } = input;
  const runs = runsOf(request.id, input.runs);
  const run = currentRun(runs);
  const strip = laneStrip(run);
  const childIds = [
    ...new Set(
      [
        ...(context?.childrenByParent.get(request.id) ?? []).map((c) => c.id),
        ...runs.map((r) => r.card.card ?? '').filter((id) => id !== request.id && id !== ''),
      ].sort(),
    ),
  ];
  const base = {
    id: request.id,
    title: displayTitle(request.title, request.description),
    childIds,
    runs,
    bead: request,
  };
  // A request re-run on a new workflow can still point `inbox.workflow` at the
  // old, closed one (calabii ca-69ws: ca-q3on closed, ca-bruf running). The
  // shared readers follow `inbox.workflow`, so hand them the open run instead.
  const openRoot = runs.filter((r) => r.card.status !== 'closed').at(-1)?.card.root;
  const subject =
    openRoot !== undefined &&
    runs.some((r) => r.card.root === openRoot && r.card.card === request.id) &&
    meta(request, 'inbox.workflow') !== openRoot
      ? { ...request, metadata: { ...request.metadata, 'inbox.workflow': openRoot } }
      : request;
  const members = context === undefined ? [] : (workflowMembers(subject, context)?.members ?? []);
  const why = context === undefined ? null : waitReasonOf(subject, members, context);
  const row: BeadAttentionRow | null =
    context === undefined ? null : beadAttentionRow(subject, sessions, context, nowMs);

  // 1. A person must answer (승인 · 결정 · 질문 · 그 밖 기다림).
  if (why !== null && PERSON_KINDS.has(why.kind)) {
    const lane = laneOfBead(why.step?.id, runs, strip);
    const marked = [...strip];
    if (lane >= 0) marked[lane] = 'wait';
    return {
      ...base,
      group: 'blocked',
      mark: 'me',
      lead: REQUESTS.waitKindWord[why.kind] ?? '',
      why: joinWhy(
        whereWhat(stepWhere(why, lane), waitWhat(why, request)),
        ageWords(why.since, nowMs),
      ),
      strip: marked,
      lane,
      ...(why.step === undefined ? {} : { waitStepId: why.step.id }),
      waitKind: why.kind,
      ...(why.mailId === undefined ? {} : { mailId: why.mailId }),
      since: why.since,
    };
  }

  // 2. The system is stuck: a stalled step, a run that failed or ended while
  //    the request stays open, nobody took it.
  const openRun = runs.some((r) => r.card.status !== 'closed');
  const failedRun = !openRun && run !== undefined && isFailOutcome(run.card.outcome);
  const stalled = row !== null && row.reason !== 'waiting-human' ? row : null;
  if (stalled !== null || failedRun) {
    const lane = laneOfBead(undefined, runs, strip);
    const marked = [...strip];
    if (lane >= 0) marked[lane] = 'fail';
    const laneName = lane >= 0 ? (REQUESTS.lanes[lane] ?? '') : '';
    const text = failedRun ? REQUESTS.runFailed(laneName) : (stalled?.summary ?? '');
    const since = failedRun
      ? (run?.card.updated_at ?? request.created_at)
      : (stalled?.updatedAt ?? request.created_at);
    return {
      ...base,
      group: 'blocked',
      mark: 'system',
      lead: REQUESTS.systemWord,
      why: joinWhy(failedRun ? text : whereWhat(laneName, text), REQUESTS.systemNothingForMe),
      strip: marked,
      lane,
      since,
    };
  }

  // 3. A hold nobody explained (old-style marker): still the operator's turn.
  if (row !== null && row.reason === 'waiting-human' && why === null) {
    const lane = laneOfBead(undefined, runs, strip);
    const marked = [...strip];
    if (lane >= 0) marked[lane] = 'wait';
    return {
      ...base,
      group: 'blocked',
      mark: 'me',
      lead: REQUESTS.waitKindWord.other ?? '',
      why: row.summary,
      strip: marked,
      lane,
      since: row.updatedAt,
    };
  }

  // 4. Moving: someone is on it, or it waits on a timer / PR / another card.
  const lane = firstLaneWith(strip, 'now');
  const laneName = lane >= 0 ? (REQUESTS.lanes[lane] ?? '') : '';
  if (why !== null) {
    return {
      ...base,
      group: 'moving',
      mark: 'moving',
      lead: REQUESTS.waitKindWord[why.kind] ?? '',
      why: joinWhy(whereWhat(laneName, waitWhat(why, request)), ageWords(why.since, nowMs)),
      strip,
      lane,
      waitKind: why.kind,
      ...(why.step === undefined ? {} : { waitStepId: why.step.id }),
      since: why.since,
    };
  }
  return {
    ...base,
    group: 'moving',
    mark: 'moving',
    lead: '',
    why:
      run === undefined
        ? REQUESTS.notStarted
        : laneName.length > 0
          ? REQUESTS.working(laneName)
          : '',
    strip,
    lane,
    since: run?.card.updated_at ?? request.updated_at ?? request.created_at,
  };
}

/** A closed request, read from its runs (and its card when fetched). */
export function doneRequest(
  requestId: string,
  allRuns: readonly RunInfo[],
  bead?: Bead,
): RequestView {
  const runs = runsOf(requestId, allRuns);
  const run = currentRun(runs);
  const strip = laneStrip(run);
  const endedAt = run?.card.updated_at ?? bead?.updated_at ?? '';
  const judgement = meta(bead, 'inbox.judgement');
  const outcome = run?.card.outcome;
  let what: string;
  let mark: RequestMark = 'done';
  if (judgement === '중복') {
    what = REQUESTS.doneDuplicate(meta(bead, 'inbox.link'));
    mark = 'dup';
  } else if (isFailOutcome(outcome)) {
    what = REQUESTS.doneFailed;
  } else if (outcome === 'skipped') {
    what = REQUESTS.doneSkipped;
    mark = 'dup';
  } else {
    const note = meta(bead, 'inbox.note');
    what =
      note === undefined
        ? REQUESTS.doneWord
        : `${REQUESTS.doneWord} · ${cutChars(note.replace(/^[^:\s]+:\s*/, ''), 40)}`;
  }
  const own = runs.find((r) => r.card.card === requestId) ?? run;
  return {
    id: requestId,
    title: displayTitle(bead?.title ?? own?.card.title ?? requestId, bead?.description),
    childIds: [
      ...new Set(runs.map((r) => r.card.card ?? '').filter((id) => id !== requestId && id !== '')),
    ],
    group: 'done',
    mark,
    lead: '',
    why: REQUESTS.doneLine(what, endedAt === '' ? '' : kstClock(endedAt)),
    strip,
    lane: -1,
    since: endedAt,
    runs,
    ...(bead === undefined ? {} : { bead }),
  };
}

export interface RequestBoard {
  blocked: RequestView[];
  moving: RequestView[];
  done: RequestView[];
  counts: { open: number; blocked: number; mine: number; system: number; doneToday: number };
}

/** Requests that finished today (KST) and are no longer open. */
export function doneTodayIds(
  allRuns: readonly RunInfo[],
  openIds: ReadonlySet<string>,
  context: WorkflowContext | undefined,
  nowMs: number,
): string[] {
  // An id outside the open set is only "closed" when the open set is whole.
  if (context === undefined || !context.complete) return [];
  const today = kstDay(new Date(nowMs).toISOString());
  const latest = new Map<string, string>();
  for (const r of allRuns) {
    const id = r.card.card === undefined ? '' : requestIdOf(r.card.card);
    if (id === '' || openIds.has(id) || context.byId.has(id)) continue;
    const at = r.card.updated_at ?? '';
    if ((latest.get(id) ?? '') < at) latest.set(id, at);
  }
  return [...latest.entries()]
    .filter(([, at]) => at !== '' && kstDay(at) === today)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([id]) => id);
}

export function buildRequestBoard(
  requests: readonly Bead[],
  input: ClassifyInput,
  doneIds: readonly string[],
  closedBeads: ReadonlyMap<string, Bead>,
): RequestBoard {
  const views = requests.map((r) => classifyRequest(r, input));
  const blocked = views
    .filter((v) => v.group === 'blocked')
    .sort(
      (a, b) =>
        Number(a.mark === 'system') - Number(b.mark === 'system') || a.since.localeCompare(b.since),
    );
  const moving = views
    .filter((v) => v.group === 'moving')
    .sort((a, b) => a.since.localeCompare(b.since));
  const done = doneIds.map((id) => doneRequest(id, input.runs, closedBeads.get(id)));
  return {
    blocked,
    moving,
    done,
    counts: {
      open: views.length,
      blocked: blocked.length,
      mine: blocked.filter((v) => v.mark === 'me').length,
      system: blocked.filter((v) => v.mark === 'system').length,
      doneToday: done.length,
    },
  };
}

// ── time ────────────────────────────────────────────────────────────────────

const CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** "2026-12-17T09:35:26Z" → "18:35" (KST). */
export function kstClock(iso: string | undefined): string {
  if (iso === undefined || iso === '') return '';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? CLOCK.format(ms) : '';
}

/** KST calendar day "2026-12-17". */
export function kstDay(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? DAY.format(ms) : '';
}

function minutesBetween(from: string | undefined, to: string | undefined): number | null {
  if (from === undefined || to === undefined) return null;
  const a = Date.parse(from);
  const b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.round((b - a) / 60_000);
}

// ── 지나온 길 ───────────────────────────────────────────────────────────────

export type DotKind = 'done' | 'skip' | 'fail' | 'wait' | 'now' | 'todo';

/** One step record: the run entry, the step bead (snapshot) and its formula step. */
export interface PathMember {
  entry: WorkflowCardStep;
  bead?: WorkflowBeadResponse;
  def?: StepDef;
  run: RunInfo;
  lane: number;
}

export type PathItemKind = 'request' | 'step' | 'round' | 'skip' | 'rerun' | 'runEnd' | 'remaining';

export interface PathItem {
  key: string;
  kind: PathItemKind;
  /** When it happened (ISO); undefined = no time column. */
  at?: string;
  dot: DotKind;
  name: string;
  sub?: string;
  text?: string;
  /** Lead of the text in the wait colour ("승인 기다림"). */
  textLead?: string;
  textTone?: 'wait' | 'fail';
  mailId?: string;
  members: PathMember[];
  run?: RunInfo;
}

export interface PathInput {
  request: Bead | undefined;
  requestId: string;
  runs: readonly RunInfo[];
  /** Snapshot step beads by id (metadata, assignee); empty while loading. */
  beads: ReadonlyMap<string, WorkflowBeadResponse>;
  /** The request's classification (wait step, kind, mail). */
  view?: Pick<RequestView, 'waitStepId' | 'waitKind' | 'mailId' | 'mark' | 'lead'>;
}

/** A step bead's metadata value (snapshot), trimmed; undefined when empty. */
export function memberMeta(member: PathMember | undefined, key: string): string | undefined {
  const value = member?.bead?.metadata?.[key]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

/** The phase word of a step (검증 / 리뷰 / …). */
export function phaseWord(member: PathMember): string {
  return (
    member.def?.metadata?.['rules.phase'] ??
    memberMeta(member, 'rules.phase') ??
    shortTitle(member.def?.title ?? member.entry.step)
  );
}

/** A verdict that means "go back and fix": the step's fail outcome, else the rule list's action. */
export function isFailingVerdict(member: PathMember): boolean {
  if (isFailOutcome(member.entry.outcome)) return true;
  const verdict = member.entry.verdict;
  const rules = member.run.rules;
  if (verdict === undefined || rules === null) return false;
  const phase = phaseWord(member);
  const row =
    rules.rules.find((r) => r.phase === phase && r.verdict === verdict) ??
    rules.rules.find((r) => r.verdict === verdict);
  return row?.action === 'fix';
}

export function verdictPlain(verdict: string | undefined): string {
  if (verdict === undefined || verdict === '') return '';
  return REQUESTS.verdictPlain[verdict] ?? verdict;
}

export function roleName(member: PathMember): string {
  const target = member.def?.target;
  return target === undefined ? '' : (REQUESTS.roleOf[target] ?? '');
}

export function stepName(member: PathMember): string {
  if (member.def?.kind === 'cleanup' || member.entry.step === 'cleanup') {
    return REQUESTS.lanes[LANE_DONE_IDX] ?? '';
  }
  return shortTitle(member.def?.title ?? member.bead?.title ?? member.entry.step);
}

export function durationWords(member: PathMember): string | undefined {
  const minutes = minutesBetween(memberMeta(member, 'pc.claimed_at'), member.entry.updated_at);
  return minutes === null ? undefined : REQUESTS.minutes(minutes);
}

/** The result line of one step: verdict in plain words, what was asked, the note. */
export function resultLine(member: PathMember): string {
  const verdict = member.entry.verdict;
  let words = verdictPlain(verdict);
  const pr = prShort(memberMeta(member, 'evidence.pr'));
  if (verdict === 'PR등록' && pr !== undefined) words = REQUESTS.prOpened(pr);
  const asked = memberMeta(member, 'inbox.asked');
  const parts = [words];
  if (asked !== undefined && member.entry.status === 'closed') {
    parts.push(REQUESTS.askedOnce(asked));
  }
  const head = parts.filter((p) => p.length > 0).join(' · ');
  const note = memberMeta(member, 'inbox.note');
  if (note === undefined) return head;
  return head.length > 0 ? `${head} — ${cutChars(note, 90)}` : cutChars(note, 90);
}

function memberFor(
  entry: WorkflowCardStep,
  run: RunInfo,
  beads: ReadonlyMap<string, WorkflowBeadResponse>,
): PathMember {
  const bead = beads.get(entry.bead);
  const def = stepDef(run.steps, entry.step);
  return {
    entry,
    run,
    lane: stepLane(entry.step, run.steps),
    ...(bead === undefined ? {} : { bead }),
    ...(def === undefined ? {} : { def }),
  };
}

// A helper step that found nothing to do (곁가지 조사 "skip", 고치기 with no fix).
function isQuietHelper(member: PathMember): boolean {
  if (helperOf(member.entry.step, member.run.steps) === undefined) return false;
  return (
    member.entry.outcome === 'skipped' ||
    member.entry.verdict === 'skip' ||
    member.entry.verdict === undefined
  );
}

function isRoundMember(member: PathMember): boolean {
  return member.lane === VR_LANE && helperOf(member.entry.step, member.run.steps) === undefined;
}

function roundText(members: readonly PathMember[]): { text: string; fail: boolean } {
  const sorted = [...members].sort(
    (a, b) => Number(isFailingVerdict(a)) - Number(isFailingVerdict(b)),
  );
  const words = sorted.map((m) => {
    const plain = verdictPlain(m.entry.verdict);
    const phase = phaseWord(m);
    return plain.startsWith(phase) ? plain : `${phase} ${plain}`;
  });
  const failing = sorted.find(isFailingVerdict);
  const noteOf =
    failing ?? [...sorted].reverse().find((m) => memberMeta(m, 'inbox.note') !== undefined);
  const note = noteOf === undefined ? undefined : memberMeta(noteOf, 'inbox.note');
  return {
    text: `${words.join(' · ')}${note === undefined ? '' : ` — ${cutChars(note, 80)}`}`,
    fail: failing !== undefined,
  };
}

function joinSub(...parts: Array<string | undefined>): string {
  return parts.filter((p): p is string => p !== undefined && p.length > 0).join(REQUESTS.roleJoin);
}

/** 「지나온 길」 for one request: time order, engine cards left out. */
export function buildPath(input: PathInput): PathItem[] {
  const items: PathItem[] = [];
  const request = input.request;
  const source = meta(request, 'intake.source');
  items.push({
    key: `request:${input.requestId}`,
    kind: 'request',
    ...(request?.created_at === undefined ? {} : { at: request.created_at }),
    dot: 'done',
    name: REQUESTS.requestIn,
    ...(source === undefined ? {} : { sub: source }),
    text: `「${cutChars(requestText(request), 80)}」`,
    members: [],
  });

  input.runs.forEach((run, runIndex) => {
    if (runIndex > 0) {
      const child =
        run.card.card !== undefined && run.card.card !== input.requestId
          ? run.card.card
          : undefined;
      items.push({
        key: `rerun:${run.card.root}`,
        kind: 'rerun',
        ...(run.card.started_at === undefined ? {} : { at: run.card.started_at }),
        dot: 'done',
        name: child === undefined ? REQUESTS.rerun(runIndex + 1) : REQUESTS.childRun(child),
        members: [],
        run,
      });
    }
    const members = (run.card.steps ?? [])
      .filter((e) => isWorkStep(e.step, run.steps))
      .map((e) => memberFor(e, run, input.beads))
      .filter((m) => m.lane >= 0);
    const closed = members
      .filter((m) => m.entry.status === 'closed' && !isQuietHelper(m))
      .sort((a, b) => (a.entry.updated_at ?? '').localeCompare(b.entry.updated_at ?? ''));
    const open = members.filter((m) => m.entry.status !== 'closed');

    // Closed steps in time order: skipped runs folded, 검증·리뷰 by round.
    const runItems: PathItem[] = [];
    const used = new Set<string>();
    for (let i = 0; i < closed.length; i++) {
      const m = closed[i] as PathMember;
      if (used.has(m.entry.bead)) continue;
      if (m.entry.outcome === 'skipped') {
        const group: PathMember[] = [];
        for (let j = i; j < closed.length; j++) {
          const g = closed[j] as PathMember;
          if (used.has(g.entry.bead)) continue;
          if (g.entry.outcome !== 'skipped') break;
          group.push(g);
          used.add(g.entry.bead);
        }
        const names = [
          ...new Set(
            [...group].sort((a, b) => a.lane - b.lane).map((g) => REQUESTS.lanes[g.lane] ?? ''),
          ),
        ].filter((n) => n !== '');
        const by = memberMeta(group[0], 'inbox.skipped_by');
        const byLane = by === undefined ? -1 : stepLane(by, run.steps);
        runItems.push({
          key: `skip:${run.card.root}:${m.entry.bead}`,
          kind: 'skip',
          dot: 'skip',
          name: REQUESTS.skippedGroup(names.join(' · ')),
          ...(by === undefined
            ? {}
            : { sub: REQUESTS.skippedBy(byLane >= 0 ? (REQUESTS.lanes[byLane] ?? by) : by) }),
          members: group,
          run,
        });
        continue;
      }
      if (isRoundMember(m) && m.entry.attempt !== undefined) {
        const attempt = m.entry.attempt;
        const round = closed.filter(
          (c) =>
            isRoundMember(c) &&
            c.entry.attempt === attempt &&
            c.entry.outcome !== 'skipped' &&
            !used.has(c.entry.bead),
        );
        for (const r of round) used.add(r.entry.bead);
        const last = round[round.length - 1] as PathMember;
        const { text, fail } = roundText(round);
        runItems.push({
          key: `round:${run.card.root}:${attempt}`,
          kind: 'round',
          ...(last.entry.updated_at === undefined ? {} : { at: last.entry.updated_at }),
          dot: fail ? 'fail' : 'done',
          name: `${REQUESTS.lanes[VR_LANE]} ${REQUESTS.attempts([attempt])}`,
          sub: REQUESTS.vrRoles,
          text,
          ...(fail ? { textTone: 'fail' as const } : {}),
          members: round,
          run,
        });
        continue;
      }
      used.add(m.entry.bead);
      const fail = isFailingVerdict(m);
      runItems.push({
        key: `step:${m.entry.bead}`,
        kind: 'step',
        ...(m.entry.updated_at === undefined ? {} : { at: m.entry.updated_at }),
        dot: fail ? 'fail' : 'done',
        name: stepName(m),
        sub: joinSub(roleName(m), durationWords(m)),
        text: resultLine(m),
        ...(fail ? { textTone: 'fail' as const } : {}),
        members: [m],
        run,
      });
    }
    items.push(...mergePassingRounds(runItems));

    // Open steps: the one the request waits on / the ones being worked, then what is left.
    const current = open.filter(
      (m) => m.entry.bead === input.view?.waitStepId || m.entry.status === 'in_progress',
    );
    for (const m of current) {
      const waiting = m.entry.bead === input.view?.waitStepId;
      const at = memberMeta(m, 'pc.claimed_at') ?? m.entry.updated_at;
      items.push({
        key: `step:${m.entry.bead}`,
        kind: 'step',
        ...(at === undefined ? {} : { at }),
        dot: waiting ? 'wait' : 'now',
        name: stepName(m),
        sub: roleName(m),
        ...(waiting
          ? {
              textLead: input.view?.lead ?? '',
              textTone: 'wait' as const,
              text: REQUESTS.waitingOnMail,
              ...(input.view?.mailId === undefined ? {} : { mailId: input.view.mailId }),
            }
          : { text: REQUESTS.laneState.now ?? '' }),
        members: [m],
        run,
      });
    }
    const left = open.filter(
      (m) => !current.includes(m) && helperOf(m.entry.step, run.steps) === undefined,
    );
    if (left.length > 0 && run.card.status !== 'closed') {
      const order = (m: PathMember) => run.steps.findIndex((s) => s.id === m.entry.step);
      const names = [
        ...new Set([...left].sort((a, b) => a.lane - b.lane || order(a) - order(b)).map(stepName)),
      ];
      items.push({
        key: `remaining:${run.card.root}`,
        kind: 'remaining',
        dot: 'todo',
        name: REQUESTS.remaining(names.join(' → ')),
        members: left,
        run,
      });
    }
    if (run.card.status === 'closed' && run.card.outcome !== 'pass') {
      const failed = isFailOutcome(run.card.outcome);
      const lane = firstLaneWith(laneStrip(run), 'fail');
      items.push({
        key: `runEnd:${run.card.root}`,
        kind: 'runEnd',
        ...(run.card.updated_at === undefined ? {} : { at: run.card.updated_at }),
        dot: failed ? 'fail' : 'skip',
        name: failed ? REQUESTS.runEndFail : REQUESTS.runEndClosed,
        ...(failed && lane >= 0 ? { text: REQUESTS.runFailed(REQUESTS.lanes[lane] ?? '') } : {}),
        ...(failed ? { textTone: 'fail' as const } : {}),
        members: [],
        run,
      });
    }
  });
  return items;
}

// Consecutive passing rounds read as one line: 「검증·리뷰 2·3회차 · 통과」.
function mergePassingRounds(items: readonly PathItem[]): PathItem[] {
  const out: PathItem[] = [];
  for (const item of items) {
    const prev = out[out.length - 1];
    if (
      item.kind === 'round' &&
      item.dot === 'done' &&
      prev?.kind === 'round' &&
      prev.dot === 'done'
    ) {
      const members = [...prev.members, ...item.members];
      const attempts = [...new Set(members.map((m) => m.entry.attempt ?? 0))].sort((a, b) => a - b);
      out[out.length - 1] = {
        ...item,
        key: `${prev.key}+${attempts.join('.')}`,
        name: `${REQUESTS.lanes[VR_LANE]} ${REQUESTS.attempts(attempts)}`,
        sub: REQUESTS.passed,
        text: roundText(item.members).text,
        members,
      };
      continue;
    }
    out.push(item);
  }
  return out;
}

/** The record shown first for an item: a round's failing member, else its verify step. */
export function primaryMember(item: PathItem): PathMember | undefined {
  if (item.members.length <= 1) return item.members[0];
  const latest = Math.max(...item.members.map((m) => m.entry.attempt ?? 0));
  const pool =
    item.dot === 'fail'
      ? item.members
      : item.members.filter((m) => (m.entry.attempt ?? 0) === latest);
  return pool.find(isFailingVerdict) ?? pool.find((m) => phaseWord(m) === '검증') ?? pool[0];
}

const EVIDENCE_ORDER = [
  'pr',
  'commit',
  'rev',
  'test',
  'tests',
  'repro',
  'read',
  'preview',
  'response',
  'diff',
  'slack',
];

/** evidence.* of a step (or the request card), labelled, in a stable order. */
export function evidenceOf(
  metadata: Readonly<Record<string, string>> | undefined,
): Array<{ key: string; label: string; value: string }> {
  const out: Array<{ key: string; label: string; value: string }> = [];
  for (const [k, v] of Object.entries(metadata ?? {})) {
    if (!k.startsWith('evidence.') || v.trim() === '') continue;
    const name = k.slice('evidence.'.length);
    out.push({
      key: name,
      label: REQUESTS.evidenceLabel[name] ?? REQUESTS.evidenceOther,
      value: v.trim(),
    });
  }
  const rank = (key: string) => {
    const i = EVIDENCE_ORDER.indexOf(key);
    return i < 0 ? EVIDENCE_ORDER.length : i;
  };
  return out.sort((a, b) => rank(a.key) - rank(b.key));
}

/** What happened right after `item` on the path. */
export function nextAfter(items: readonly PathItem[], item: PathItem): PathItem | undefined {
  const i = items.findIndex((x) => x.key === item.key);
  return i < 0 ? undefined : items[i + 1];
}
