import type { Bead } from 'gas-city-dashboard-shared/pc-supervisor';

// Why a card waits — the one place that classifies a wait (plasma: 「내 차례」
// 기다림 줄). A row used to say only WHO it waits on ("훈기 21분째 기다리는
// 중"); the operator could not tell an approval from a design pick from a
// question without opening the mail.
//
// Every wait is one gate card now (rules pack card-wait.sh, 2026-12-17): a gate
// blocking the step with metadata wait.kind (mail · card · timer · pr · ci),
// wait.target, wait.reason, wait.verdict. Such a gate is read first. Without
// one the kind is read from what the cards already carry, in this order
// (first hit decides):
//   1. the verdict name (규칙 팩 rules/rules.toml 판정): a step's `inbox.asked`,
//      the request card's `inbox.decision`, a human gate title
//      "Gate: human <판정> <카드>", or the verdict in a mail subject;
//   2. the mail subject tag `[결정]` / `[질문]` (rules pack PR #14:
//      "[결정]/[질문]/[알림] <판정>: <카드> <요약>");
//   3. the gate kind: an open gate card blocking a step (`await_type`
//      timer / gh:pr / gh:run → automatic wait, bead → another card first),
//      and a step's `inbox.prereq` (another card first).
// When nothing is found the caller keeps the old "who · how long" text.
//
// Evidence gathering (waitEvidenceOf) and classification (classifyWait) are
// split: the wait gate adds one piece of evidence (gathering) and its kind
// picks the branch (classification).

/** 승인 / 결정 / 질문 / 자동 대기 / 먼저 할 일 / 그 밖 기다림. */
export type WaitKind = 'approve' | 'decide' | 'question' | 'auto' | 'prereq' | 'other';

/** Display order: what the operator must answer comes first. */
export const WAIT_KIND_RANK: Readonly<Record<WaitKind, number>> = {
  approve: 0,
  decide: 1,
  question: 2,
  other: 3,
  prereq: 4,
  auto: 5,
};

// Verdict name → kind. Names are the rules pack's 판정 (rules/rules.toml);
// verdicts whose action is `ask`/`block` and which reach a person. A name not
// listed here falls through to the mail tag, then the gate kind.
const VERDICT_KIND: ReadonlyMap<string, WaitKind> = new Map<string, WaitKind>([
  // 승인: a yes/no on one action (merge, scope change).
  ['핫픽스승인', 'approve'],
  ['핫픽스병합', 'approve'],
  ['병합승인', 'approve'],
  ['개발병합', 'approve'],
  ['승인필요', 'approve'],
  ['범위초과', 'approve'],
  // 결정: pick among options ([결정] mails).
  ['시안선택', 'decide'],
  ['정책결정', 'decide'],
  ['한도초과', 'decide'],
  ['선택필요', 'decide'],
  ['설계충돌', 'decide'],
  ['데이터오류', 'decide'],
  ['로그없음', 'decide'],
  ['역병합충돌', 'decide'],
  // 질문: the worker needs a fact or access only a person has ([질문] mails).
  ['입력부족', 'question'],
  ['저장소모름', 'question'],
  ['재현권한', 'question'],
  ['권한없음', 'question'],
  ['작업차단', 'question'],
  ['자료없음', 'question'],
  ['전달불명', 'question'],
  ['규칙없음', 'question'],
]);

// Human gates opened by the workflow itself carry an English await id.
const AWAIT_ID_VERDICT: ReadonlyMap<string, string> = new Map([
  ['hotfix-approval', '핫픽스승인'],
  ['merge-approval', '병합승인'],
]);

const MAIL_TAG_KIND: ReadonlyMap<string, WaitKind> = new Map<string, WaitKind>([
  ['결정', 'decide'],
  ['질문', 'question'],
]);

const AUTO_GATE_TYPES: ReadonlySet<string> = new Set(['timer', 'gh:pr', 'gh:run']);

// card-wait.sh wait.kind → how the row reads it. mail = a person's answer
// (verdict → tag → question), card = another card first, the rest automatic.
// A CI wait is a timer re-check underneath (gh:run gates stay open on a failed
// run), shown as the run it waits for.
const WAIT_GATE_KINDS: ReadonlySet<string> = new Set(['mail', 'card', 'timer', 'pr', 'ci']);

/** One piece of evidence about why a card waits. */
export interface WaitEvidence {
  /** 판정 이름 when one is written down (asked / decision / gate title). */
  verdict?: string;
  /** The question mail: its id (always) and the bead when it is in view. */
  mailId?: string;
  mail?: Bead;
  /** The open gate card blocking the step. */
  gate?: Bead;
  /** The card that has to finish first (`inbox.prereq`). */
  prereqId?: string;
  /** The step / child card the wait sits on; undefined = the card itself. */
  step?: Bead | undefined;
  /** When the wait started (ISO). */
  since: string;
}

export interface WaitReason {
  kind: WaitKind;
  /** 판정 이름 (raw) — the dictionary turns it into plain words. */
  verdict?: string;
  /** Automatic wait: gate kind (timer / gh:pr / gh:run). */
  gateType?: string;
  /** Automatic wait: what it waits for — PR "owner/repo#12", run id, due time "21:30". */
  gateTarget?: string;
  /** Another card first: its id. */
  prereqId?: string;
  /** The step / child card the wait sits on. */
  step?: Bead;
  /** The question mail to open. */
  mailId?: string;
  /** The mail subject without "Re:" / tag, cut short — said when no verdict is named. */
  mailSubject?: string;
  since: string;
}

const MAIL_SUBJECT_MAX_CHARS = 30;

/** What the evidence reader needs from the selector's indexed view. */
export interface WaitLookup {
  byId: ReadonlyMap<string, Bead>;
  /** The open set is whole: an id missing from byId is closed. */
  complete: boolean;
}

/**
 * Why `card` waits, read from the card and its step/child cards (`members`),
 * or null when nothing says. The single entry point the rows use.
 */
export function waitReasonOf(
  card: Bead,
  members: readonly Bead[],
  lookup: WaitLookup | undefined,
): WaitReason | null {
  for (const evidence of waitEvidenceOf(card, members, lookup)) {
    const reason = classifyWait(evidence);
    if (reason !== null) return reason;
  }
  return null;
}

/** Classify one piece of evidence: verdict name → mail tag → gate kind. */
export function classifyWait(evidence: WaitEvidence): WaitReason | null {
  const waitKind = evidence.gate === undefined ? undefined : waitGateKind(evidence.gate);
  if (waitKind !== undefined && waitKind !== 'mail') return classifyWaitGate(evidence, waitKind);
  const mailTitle = evidence.mail?.title;
  const parsed = mailTitle === undefined ? undefined : parseMailSubject(mailTitle);
  const verdict =
    evidence.verdict ??
    (evidence.gate === undefined ? undefined : gateVerdict(evidence.gate)) ??
    parsed?.verdict;
  const rest =
    parsed?.rest ??
    (waitKind === 'mail' && evidence.gate !== undefined
      ? meta(evidence.gate, 'wait.reason')
      : undefined);
  const subject = rest === undefined ? undefined : cutChars(rest);
  const base = {
    ...(evidence.step === undefined ? {} : { step: evidence.step }),
    ...(evidence.mailId === undefined ? {} : { mailId: evidence.mailId }),
    ...(subject === undefined || subject.length === 0 ? {} : { mailSubject: subject }),
    since: evidence.since,
  };
  // 1. verdict name
  const byVerdict = verdict === undefined ? undefined : VERDICT_KIND.get(verdict);
  if (byVerdict !== undefined) return { kind: byVerdict, verdict: verdict as string, ...base };
  // 2. mail tag
  const byTag = parsed?.tag === undefined ? undefined : MAIL_TAG_KIND.get(parsed.tag);
  if (byTag !== undefined) {
    return { kind: byTag, ...(verdict === undefined ? {} : { verdict }), ...base };
  }
  // A mail wait gate always asks a person (through the intake desk).
  if (waitKind === 'mail') {
    return verdict === undefined
      ? { kind: 'question', ...base }
      : { kind: 'other', verdict, ...base };
  }
  // 3. gate kind / another card first
  const gate = evidence.gate;
  if (gate !== undefined) {
    const type = gate.await_type?.trim() ?? '';
    if (AUTO_GATE_TYPES.has(type)) {
      const target = gateTarget(gate);
      return {
        kind: 'auto',
        gateType: type,
        ...(target === undefined ? {} : { gateTarget: target }),
        ...base,
      };
    }
    if (type === 'bead') {
      const id = gate.await_id?.trim();
      return { kind: 'prereq', ...(id ? { prereqId: id } : {}), ...base };
    }
  }
  if (evidence.prereqId !== undefined) {
    return { kind: 'prereq', prereqId: evidence.prereqId, ...base };
  }
  // A named verdict nobody mapped yet still says more than "who".
  if (verdict !== undefined) return { kind: 'other', verdict, ...base };
  return null;
}

// A card-wait.sh gate that is not a person's answer: another card first, or
// an automatic wait (time · PR merge · CI run).
function classifyWaitGate(evidence: WaitEvidence, waitKind: string): WaitReason {
  const gate = evidence.gate as Bead;
  const target = meta(gate, 'wait.target');
  const base = {
    ...(evidence.step === undefined ? {} : { step: evidence.step }),
    since: evidence.since,
  };
  if (waitKind === 'card') {
    const id = evidence.prereqId ?? target ?? gate.await_id?.trim();
    return { kind: 'prereq', ...(id ? { prereqId: id } : {}), ...base };
  }
  if (waitKind === 'pr') {
    const awaitId = gate.await_id ?? target;
    const pr = gateTarget({
      ...gate,
      await_type: 'gh:pr',
      ...(awaitId === undefined ? {} : { await_id: awaitId }),
    });
    return {
      kind: 'auto',
      gateType: 'gh:pr',
      ...(pr === undefined ? {} : { gateTarget: pr }),
      ...base,
    };
  }
  if (waitKind === 'ci') {
    const run = target === undefined ? undefined : runName(target);
    return {
      kind: 'auto',
      gateType: 'gh:run',
      ...(run === undefined ? {} : { gateTarget: run }),
      ...base,
    };
  }
  const due = gateTarget({ ...gate, await_type: 'timer' });
  return {
    kind: 'auto',
    gateType: 'timer',
    ...(due === undefined ? {} : { gateTarget: due }),
    ...base,
  };
}

// ".../o/r/actions/runs/123" → "o/r 123"; anything else as given.
function runName(target: string): string {
  const url = /github\.com\/([^/\s]+\/[^/\s]+)\/actions\/runs\/(\d+)/.exec(target);
  return url === null ? cutChars(target) : `${url[1]} ${url[2]}`;
}

function waitGateKind(gate: Bead): string | undefined {
  const kind = meta(gate, 'wait.kind');
  return kind !== undefined && WAIT_GATE_KINDS.has(kind) ? kind : undefined;
}

/**
 * Evidence, strongest first: wait gate cards (card-wait.sh), questions asked
 * on steps, the request card's decision, mails a step is parked on, gates,
 * cards that must finish first.
 */
export function waitEvidenceOf(
  card: Bead,
  members: readonly Bead[],
  lookup: WaitLookup | undefined,
): WaitEvidence[] {
  const out: WaitEvidence[] = [];
  const holders: Array<{ bead: Bead; step: Bead | undefined }> = [
    ...members.map((bead) => ({ bead, step: bead })),
    { bead: card, step: undefined },
  ];
  // 0. A wait gate card (card-wait.sh: wait.kind) blocking a step: the kind,
  //    target and verdict are written on the gate itself.
  for (const { bead, step } of holders) {
    const gate = openGateOf(bead, lookup);
    if (gate === undefined) continue;
    const kind = waitGateKind(gate);
    if (kind === undefined) continue;
    const since = gate.created_at;
    if (kind === 'mail') {
      const verdict = meta(gate, 'wait.verdict') ?? meta(bead, 'inbox.asked');
      const mailId = meta(gate, 'wait.target') ?? gate.await_id?.trim();
      const evidence = withMail(
        { ...(verdict === undefined ? {} : { verdict }), gate, step, since },
        mailId,
        lookup,
      );
      out.push({ ...evidence, since });
      continue;
    }
    const prereqId = kind === 'card' ? meta(bead, 'inbox.prereq') : undefined;
    out.push({ gate, step, since, ...(prereqId === undefined ? {} : { prereqId }) });
  }
  // 1. A step asked a person (`inbox.asked`) and no answer came back.
  for (const { bead, step } of holders) {
    const verdict = meta(bead, 'inbox.asked');
    if (verdict === undefined || meta(bead, 'inbox.human_answer') !== undefined) continue;
    const mailId = meta(bead, 'inbox.asked_mail');
    if (mailId !== undefined && mailClosed(mailId, lookup)) continue;
    out.push(withMail({ verdict, step, since: movedAt(bead) }, mailId, lookup));
  }
  // 2. A decision written on the card (request card or child card).
  for (const { bead, step } of holders) {
    const verdict = meta(bead, 'inbox.decision');
    const mailId = meta(bead, 'inbox.decision_mail');
    if (verdict === undefined && mailId === undefined) continue;
    if (mailId !== undefined && mailClosed(mailId, lookup)) continue;
    out.push(
      withMail(
        { ...(verdict === undefined ? {} : { verdict }), step, since: movedAt(bead) },
        mailId,
        lookup,
      ),
    );
  }
  // 3. A step parked on an open mail (blocked on it, or naming it).
  for (const { bead, step } of holders) {
    const mail = openMailOf(bead, lookup);
    if (mail === undefined) continue;
    out.push({ mailId: mail.id, mail, step, since: mail.created_at });
  }
  // 4. An open gate card blocking a step (or named by `inbox.gate`).
  for (const { bead, step } of holders) {
    const gate = openGateOf(bead, lookup);
    if (gate === undefined) continue;
    out.push({ gate, step, since: gate.created_at });
  }
  // 5. Another card has to finish first.
  for (const { bead, step } of holders) {
    const prereqId = meta(bead, 'inbox.prereq');
    if (prereqId === undefined) continue;
    out.push({ prereqId, step, since: movedAt(bead) });
  }
  return out;
}

/** "[결정] 시안선택: ca-4pi3 …" → tag 결정, verdict 시안선택. "Re: " is skipped. */
export function parseMailSubject(subject: string): {
  tag?: string;
  verdict?: string;
  rest?: string;
} {
  let rest = subject.trim();
  for (;;) {
    const re = /^re\s*:\s*/i.exec(rest);
    if (re === null) break;
    rest = rest.slice(re[0].length);
  }
  let tag: string | undefined;
  const tagMatch = /^\[([^\]]+)\]\s*/.exec(rest);
  if (tagMatch !== null) {
    tag = tagMatch[1]?.trim();
    rest = rest.slice(tagMatch[0].length);
  }
  // "<판정>: <카드>" — the verdict is one word right before a colon that a
  // card id follows, so "city warm-up: 9 checks" is not read as a verdict.
  const verdictMatch = /^([^\s:[\]]+)\s*:\s*[a-z][a-z0-9]*-[a-z0-9][a-z0-9.-]*/i.exec(rest);
  const verdict = verdictMatch?.[1];
  return {
    ...(tag === undefined || tag.length === 0 ? {} : { tag }),
    ...(verdict === undefined ? {} : { verdict }),
    rest,
  };
}

function cutChars(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  if (chars.length <= MAIL_SUBJECT_MAX_CHARS) return chars.join('');
  return `${chars.slice(0, MAIL_SUBJECT_MAX_CHARS).join('').trimEnd()}…`;
}

// "Gate: human 작업차단 ca-810u" → 작업차단; await id "hotfix-approval" → 핫픽스승인.
function gateVerdict(gate: Bead): string | undefined {
  if (gate.await_type?.trim() !== 'human') return undefined;
  const awaitId = gate.await_id?.trim();
  if (awaitId !== undefined) {
    const mapped = AWAIT_ID_VERDICT.get(awaitId);
    if (mapped !== undefined) return mapped;
  }
  // "Gate: human <판정> <카드>" (now) or "기다림: <판정> — …" (one gate card per wait, planned).
  const title = gate.title.trim();
  const match = /^gate:\s*human\s+(\S+)/i.exec(title) ?? /^기다림\s*:\s*([^\s—]+)/.exec(title);
  const word = match?.[1];
  if (word === undefined) return undefined;
  return AWAIT_ID_VERDICT.get(word) ?? word;
}

// What an automatic gate waits for, in a few characters.
function gateTarget(gate: Bead): string | undefined {
  const type = gate.await_type?.trim();
  const awaitId = gate.await_id?.trim() ?? '';
  if (type === 'gh:pr') {
    const url = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(awaitId);
    if (url !== null) return `${url[1]}#${url[2]}`;
    if (/^\d+$/.test(awaitId)) {
      const repo = meta(gate, 'repo');
      return repo === undefined ? `#${awaitId}` : `${repo}#${awaitId}`;
    }
    return awaitId.length > 0 ? awaitId : undefined;
  }
  if (type === 'gh:run') return awaitId.length > 0 ? awaitId : undefined;
  if (type === 'timer') {
    const ms = durationMs(gate.timeout as unknown);
    const start = Date.parse(gate.created_at);
    if (ms === null || !Number.isFinite(start)) return undefined;
    return clockTime(start + ms);
  }
  return undefined;
}

// bd writes timeouts as Go nanoseconds; a duration string ("1h30m") also reads.
export function durationMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value / 1e6;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text) / 1e6;
  let total = 0;
  let matched = false;
  for (const part of text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = Number(part[1]);
    const unit = part[2];
    total += unit === 'h' ? n * 3_600_000 : unit === 'm' ? n * 60_000 : unit === 's' ? n * 1000 : n;
  }
  return matched && total > 0 ? total : null;
}

function clockTime(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function withMail(
  evidence: WaitEvidence,
  mailId: string | undefined,
  lookup: WaitLookup | undefined,
): WaitEvidence {
  if (mailId === undefined) return evidence;
  const mail = lookup?.byId.get(mailId);
  return mail === undefined
    ? { ...evidence, mailId }
    : { ...evidence, mailId, mail, since: mail.created_at };
}

// A mail the complete open set no longer holds was answered (archived).
function mailClosed(mailId: string, lookup: WaitLookup | undefined): boolean {
  if (lookup === undefined) return false;
  const mail = lookup.byId.get(mailId);
  if (mail !== undefined) return mail.status === 'closed';
  return lookup.complete;
}

function openMailOf(bead: Bead, lookup: WaitLookup | undefined): Bead | undefined {
  if (lookup === undefined) return undefined;
  for (const id of linkedIds(bead)) {
    const mail = lookup.byId.get(id);
    if (mail !== undefined && mail.issue_type === 'message' && mail.status !== 'closed') {
      return mail;
    }
  }
  return undefined;
}

function openGateOf(bead: Bead, lookup: WaitLookup | undefined): Bead | undefined {
  if (lookup === undefined) return undefined;
  const named = meta(bead, 'inbox.gate');
  for (const id of named === undefined ? linkedIds(bead) : [named, ...linkedIds(bead)]) {
    const gate = lookup.byId.get(id);
    if (gate !== undefined && gate.issue_type === 'gate' && gate.status !== 'closed') return gate;
  }
  return undefined;
}

// Ids the card is blocked on, then ids named in its metadata.
function linkedIds(bead: Bead): string[] {
  return [
    ...(bead.dependencies ?? [])
      .filter((dep) => dep.type === 'blocks')
      .map((dep) => dep.depends_on_id.trim()),
    ...Object.values(bead.metadata ?? {}).map((value) => value.trim()),
  ];
}

function movedAt(bead: Bead): string {
  return bead.updated_at ?? bead.created_at;
}

function meta(bead: Bead, key: string): string | undefined {
  const value = bead.metadata?.[key]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}
