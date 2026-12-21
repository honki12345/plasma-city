// 요청마다 보고서 한 장 — 늘 최신인 문서(2026-12-21 훈기님 A안 · ca-brxoax).
//
// 메일을 쌓아 읽는 대신, 요청마다 보고서 한 장을 담당이 묻거나 답할 때마다 고쳐 쓴다.
// 담당 도구(plasma-city-rules card-thread.sh report · report_doc.py)가 요청 카드 metadata 에 판을 적는다:
//   report.version  마지막 판 번호
//   report.v<N>     {"v":N,"at":"…","by":"…","change":"바뀐 곳: …",
//                    "sections":[{"name":"요청","text":"문단\n\n문단",
//                                 "choices":[{"name":"A","text":"…","recommended":true}],"images":["/…/a.png"]}]}
// 메일함은 최신 판 한 장을 보여 주고, 앞 판에 없던 문단은 파란 줄로 짚는다(「N번째로 고쳐 씀 · 바뀐 곳 N군데」).
// 옛 판 보기는 없다(훈기님 「판 히스토리 남겨둘 필요 없음」) — 앞 판은 바뀐 곳 짚기에만 쓴다.
//
// 칸 이름 약속(2026-12-21 ca-01zasd 기획): 「핵심」(맨 위 1~3줄 · 화면이 제목 바로 아래에 눈에 띄게) ·
// 「요청」(정리한 글 · 그대로 보임) · 「원문」(화면이 접어서 보임). 옛 이름 「무엇이 불편했나」는 「요청」으로 읽는다.
//
// 판이 아직 없으면(담당이 고쳐 쓰기 전 요청) 카드에 이미 적힌 기록으로 한 장을 만든다:
//   요청·알아본 것 = 담당자가 적은 report.request_summary·report.research_summary (없으면 원문만 접어 둠).
//   요청 원문 = 요청 카드 설명 · 조사 기록 = evidence.cause · 지금까지 정한 것 = inbox.scope ·
//   만든 것 = PR·결과 · 지금 정할 것 = 열린 질문(답 버튼의 안 A·B·C … · 질문 메일에 붙은 그림 그대로).
// 카드에 안 묶인 메일(mayor 답장 등)도 같은 모양: mayor 가 답할 때 보고서 글을 직접 써서(2026-12-21 훈기님 B안 · ca-nt6s46 ·
// plasma-city-rules mail-report.sh) 그 스레드의 보고서 메일(첫 메일) metadata 에 같은 report.v<N> 판과 report.thread=<스레드>를 적는다 →
// buildThreadReport. 보고서 글이 없고 답할 질문만 있으면 「지금 정할 것」 칸 하나(buildMailReport).
//
// 글은 점 목록 대신 문단으로 보이고, 카드 번호는 본문에서 뺀다.

import type { SupervisorBead } from '../supervisor/beadReads';
import { splitAttachments } from './mailAttachments';

export const REPORT_VERSION_META_KEY = 'report.version';
export const REQUEST_WORKFLOW_META_KEY = 'inbox.workflow';
/** 카드에 안 묶인 대화의 보고서를 둔 메일 — 그 대화(스레드) id(mail-report.sh · ca-nt6s46). */
export const REPORT_THREAD_META_KEY = 'report.thread';

export interface ReportChoice {
  name: string;
  text: string;
  recommended: boolean;
}

export interface ReportSection {
  name: string;
  /** 문단(점 목록이 아니라 두세 문장씩). */
  paragraphs: string[];
  /** 고를 안 A·B·C …(글로 · 안마다 그림을 따로 두지 않는다). */
  choices: ReportChoice[];
  /** 그림 — 메일 첨부 경로(또는 주소). 한 장이든 여러 장이든 그대로. */
  images: string[];
  /** 이 칸이 지금 정할 것(답 칸이 이 칸 아래에 붙는다). */
  pending?: boolean;
}

export interface ReportVersion {
  v: number;
  at: string;
  by: string;
  change: string;
  sections: ReportSection[];
}

export interface RequestReport {
  requestId: string;
  title: string;
  /** 판 1 → 마지막 판. 담당이 쓴 판이 없으면 지금 기록으로 만든 한 장(derived). */
  versions: ReportVersion[];
  derived: boolean;
}

/** 지금 열린 질문(답 버튼 · 질문 메일) — 보고서 「지금 정할 것」 칸을 채운다. */
export interface PendingQuestion {
  question: string;
  choices: ReportChoice[];
  images: string[];
}

export const PENDING_SECTION = '정할 것';
const PREVIOUS_QUESTION = '이전 질문';
export const REQUEST_SOURCE = '요청 원문';
export const RESEARCH_SOURCE = '조사 기록';
/** 맨 위 핵심 1~3줄 — 다른 칸 순서와 상관없이 제목 바로 아래에 눈에 띄게. */
export const CORE_SECTION = '핵심';
/** 정리한 요청 글(그대로 보임). */
export const REQUEST_SECTION = '요청';
/** 요청 원문(접어서 보임). */
export const ORIGINAL_SECTION = '원문';
/** 옛 칸 이름 → 지금 이름. */
const LEGACY_SECTION_NAMES: Readonly<Record<string, string>> = {
  '무엇이 불편했나': REQUEST_SECTION,
  '지금 정할 것': PENDING_SECTION,
};

/** 칸 이름을 지금 약속대로(옛 「무엇이 불편했나」 → 「요청」). */
export function sectionName(name: string): string {
  return LEGACY_SECTION_NAMES[name] ?? name;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 글 → 문단: 빈 줄로 나누고, 한 문단 안의 줄바꿈과 앞의 「- 」·「• 」 목록 표시는 이어 쓴다. */
export function toParagraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.trim().replace(/^[-•*]\s+/, ''))
        .filter((l) => l !== '')
        .join(' ')
        .trim(),
    )
    .filter((p) => p !== '');
}

/** 본문에서 카드 번호(ca-xxxx · ca-wisp-xxxx)를 뺀다 — 빈 괄호·겹친 「·」도 치운다. */
export function stripCardIds(s: string, prefix = 'ca'): string {
  if (prefix === '') return s;
  const id = new RegExp(`\\b${prefix}-(?:wisp-)?[a-z0-9]{4,8}(?:\\.\\d+)?\\b`, 'g');
  return s
    .replace(id, '\u0001')
    .replace(/\u0001\s*[·,]\s*/g, '')
    .replace(/\s*[·,]\s*\u0001/g, '')
    .replace(/\u0001/g, '')
    .replace(/([(（])\s+/g, '$1')
    .replace(/\s*[(（]\s*[)）]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.)）])/g, '$1')
    .trim();
}

function parseChoices(value: unknown): ReportChoice[] {
  if (!Array.isArray(value)) return [];
  const out: ReportChoice[] = [];
  for (const raw of value) {
    if (raw === null || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const name = text(r.name) || text(r.label);
    const t = text(r.text) || text(r.note);
    if (name === '' && t === '') continue;
    out.push({ name, text: t, recommended: r.recommended === true });
  }
  return out;
}

function parseSection(raw: unknown): ReportSection | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = sectionName(text(r.name));
  if (name === '') return null;
  const paragraphs = Array.isArray(r.paragraphs)
    ? r.paragraphs.map(text).filter((p) => p !== '')
    : toParagraphs(text(r.text));
  const images = Array.isArray(r.images) ? r.images.map(text).filter((p) => p !== '') : [];
  const section: ReportSection = { name, paragraphs, choices: parseChoices(r.choices), images };
  if (paragraphs.length === 0 && section.choices.length === 0 && images.length === 0) return null;
  return section;
}

/** 요청 카드 report.v1 … report.v<N> 을 판 순서대로. 모양이 틀린 판은 건너뛴다. */
export function parseReportVersions(
  metadata: Readonly<Record<string, string>> | undefined | null,
): ReportVersion[] {
  if (metadata == null) return [];
  const nums = new Set<number>();
  for (const key of Object.keys(metadata)) {
    const m = key.match(/^report\.v(\d+)$/);
    if (m?.[1] !== undefined) nums.add(Number(m[1]));
  }
  const out: ReportVersion[] = [];
  for (const n of [...nums].sort((a, b) => a - b)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(metadata[`report.v${n}`] ?? '');
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== 'object') continue;
    const p = parsed as Record<string, unknown>;
    const sections = Array.isArray(p.sections)
      ? p.sections.map(parseSection).filter((s): s is ReportSection => s !== null)
      : [];
    if (sections.length === 0) continue;
    out.push({ v: n, at: text(p.at), by: text(p.by), change: text(p.change), sections });
  }
  return out;
}

/** 요청 카드인지(인박스 순서표가 딸린 카드이거나 담당이 보고서를 쓴 카드). */
export function isRequestCard(card: SupervisorBead | null | undefined): card is SupervisorBead {
  const meta = card?.metadata;
  if (meta === undefined) return false;
  return text(meta[REQUEST_WORKFLOW_META_KEY]) !== '' || text(meta[REPORT_VERSION_META_KEY]) !== '';
}

function newestFirst(steps: ReadonlyArray<SupervisorBead>): SupervisorBead[] {
  const at = (b: SupervisorBead) => b.updated_at ?? b.created_at;
  return [...steps].sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
}

function uniqueMeta(beads: ReadonlyArray<SupervisorBead>, key: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of beads) {
    const v = text(b.metadata?.[key]);
    if (v === '' || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

function idPrefix(id: string): string {
  const i = id.indexOf('-');
  return i > 0 ? id.slice(0, i) : '';
}

/** 요청 원문: 첫 「메일: …」 머리 줄과 뒤의 괄호 주석(앞 카드 …)은 빼고 문단으로. 그림은 따로. */
function problemOf(request: SupervisorBead, prefix: string): { paragraphs: string[]; images: string[] } {
  const { text: body, images } = splitAttachments(request.description ?? '');
  const lines = body.split('\n');
  if (/^(메일|슬랙|Slack)\s*[:：]/.test(lines[0]?.trim() ?? '')) lines.shift();
  const paragraphs = toParagraphs(lines.join('\n'))
    .filter((p) => !/^첨부\s*[:：]/.test(p))
    .map((p) => stripCardIds(p, prefix))
    .filter((p) => p !== '' && p !== '()');
  return { paragraphs, images: images.map((i) => i.path) };
}

/** 담당이 쓴 판이 없을 때: 카드에 이미 적힌 기록으로 보고서 한 장. */
export function derivedReportVersion(
  request: SupervisorBead,
  steps: ReadonlyArray<SupervisorBead>,
  pending: PendingQuestion | null,
): ReportVersion {
  const prefix = idPrefix(request.id);
  const ordered = newestFirst(steps);
  const all = [request, ...ordered];
  const sections: ReportSection[] = [];
  const addSummary = (name: string, key: string) => {
    const paragraphs = toParagraphs(uniqueMeta(all, key)[0] ?? '')
      .map((p) => stripCardIds(p, prefix))
      .filter(Boolean);
    if (paragraphs.length > 0) sections.push({ name, paragraphs, choices: [], images: [] });
  };
  addSummary(REQUEST_SECTION, 'report.request_summary');
  const problem = problemOf(request, prefix);
  if (problem.paragraphs.length > 0 || problem.images.length > 0) {
    sections.push({ name: REQUEST_SOURCE, paragraphs: problem.paragraphs, choices: [], images: problem.images });
  }
  addSummary('알아본 것', 'report.research_summary');
  const research = uniqueMeta(ordered, 'evidence.cause').flatMap((c) =>
    toParagraphs(c).map((p) => stripCardIds(p, prefix)),
  );
  if (research.length > 0) sections.push({ name: RESEARCH_SOURCE, paragraphs: research, choices: [], images: [] });
  const scope = uniqueMeta(all, 'inbox.scope')[0] ?? '';
  if (scope !== '') {
    // 「… + … + …」로 이어 쓴 범위는 한 덩어리씩 문단으로.
    const decided = scope
      .split(/\s\+\s/)
      .map((p) => stripCardIds(p.trim(), prefix))
      .filter((p) => p !== '');
    sections.push({ name: '지금까지 정한 것', paragraphs: decided, choices: [], images: [] });
  }
  const made: string[] = [];
  const designs = uniqueMeta(all, 'evidence.design');
  for (const pr of [...uniqueMeta(all, 'evidence.pr'), text(request.external_ref)]) {
    if (/^https?:\/\//.test(pr) && !made.includes(pr)) made.push(pr);
  }
  const result = text(request.metadata?.['inbox.result']);
  if (result !== '') made.push(stripCardIds(result, prefix));
  if (made.length > 0 || designs.length > 0) {
    sections.push({ name: '만든 것', paragraphs: made, choices: [], images: designs });
  }
  if (pending !== null) sections.push(pendingSection(pending));
  return { v: 0, at: request.updated_at ?? request.created_at, by: '', change: '', sections };
}

function pendingSection(pending: PendingQuestion): ReportSection {
  return {
    name: PENDING_SECTION,
    paragraphs: pending.question === '' ? [] : [pending.question],
    choices: pending.choices,
    images: pending.images,
    pending: true,
  };
}

/** 답 칸이 붙을 칸: 「pending」 표시, 없으면 고를 안이 있는 마지막 칸, 없으면 이름에 「정할 것」이 든 칸. */
export function pendingSectionIndex(sections: ReadonlyArray<ReportSection>): number {
  const marked = sections.findIndex((s) => s.pending === true);
  if (marked >= 0) return marked;
  for (let i = sections.length - 1; i >= 0; i--) if ((sections[i]?.choices.length ?? 0) > 0) return i;
  return sections.findIndex((s) => s.name.includes('정할 것'));
}

export function buildRequestReport(
  request: SupervisorBead,
  steps: ReadonlyArray<SupervisorBead>,
  pending: PendingQuestion | null = null,
): RequestReport {
  const versions = versionsWithQuestion(request, pending);
  if (versions.length > 0) {
    return { requestId: request.id, title: request.title, versions, derived: false };
  }
  return {
    requestId: request.id,
    title: request.title,
    versions: [derivedReportVersion(request, steps, pending)],
    derived: true,
  };
}

/**
 * 카드에 안 묶인 결정·질문 메일(mayor 가 묻는 것 등)도 같은 보고서 모양: 제목은 스레드 제목(머리말·카드 번호 뗌),
 * 「지금 정할 것」 칸 하나(물음 · 고를 안 A·B·C … · 그림 그대로) — 메일 글 전체는 바로 아래 주고받은 메일에 그대로 있으니
 * 보고서에 다시 옮겨 쓰지 않는다. 열린 질문이 없으면 null(메일 그대로 읽는다).
 */
export function buildMailReport(
  messages: ReadonlyArray<{ subject: string; created_at: string }>,
  pending: PendingQuestion | null,
): RequestReport | null {
  const first = messages[0];
  if (first === undefined || pending === null) return null;
  const last = messages[messages.length - 1] ?? first;
  return {
    requestId: '',
    title: pendingQuestion(first.subject),
    versions: [{ v: 0, at: last.created_at, by: '', change: '', sections: [pendingSection(pending)] }],
    derived: true,
  };
}

/**
 * 카드에 안 묶인 대화의 보고서(2026-12-21 훈기님 B안 · ca-nt6s46): mayor 가 답할 때 쓴 판(보고서 메일의 report.v<N>)을
 * 요청 보고서와 같은 모양으로(최신 판 한 장 · 바뀐 문단 파란 줄). 제목은 대화 제목(Re:·머리말·카드 번호 뗌).
 * 답할 질문이 열려 있는데 최신 판에 정할 것 칸이 없으면 맨 끝에 「지금 정할 것」을 붙인다(답 칸이 그 아래). 판이 없으면 null.
 */
export function buildThreadReport(
  holder: SupervisorBead,
  subject: string,
  pending: PendingQuestion | null = null,
): RequestReport | null {
  const versions = versionsWithQuestion(holder, pending);
  if (versions.length === 0) return null;
  return { requestId: '', title: pendingQuestion(subject) || '메일 대화', versions, derived: false };
}

function versionsWithQuestion(holder: SupervisorBead, pending: PendingQuestion | null): ReportVersion[] {
  const versions = parseReportVersions(holder.metadata);
  const last = versions[versions.length - 1];
  if (last === undefined || pending === null) return versions;

  // 메일 제목은 보고서의 물음과 다를 수 있다. A/B 같은 글자만으로는 같은 안인지 알 수 없다.
  const current = last.sections.find((section) => {
    if (!section.name.includes('정할 것') && section.choices.length === 0) return false;
    const sameQuestion = pending.question !== '' && section.paragraphs.includes(pending.question);
    if (pending.choices.length === 0) return sameQuestion;
    return section.choices.length === pending.choices.length && pending.choices.every((choice, i) => {
      const saved = section.choices[i];
      return saved?.name === choice.name && (choice.text === '' ? sameQuestion : saved.text === choice.text);
    });
  });
  for (const section of last.sections) {
    if (section === current) section.pending = true;
    else if (section.name === PENDING_SECTION) section.name = PREVIOUS_QUESTION;
  }
  if (current === undefined) last.sections.push(pendingSection(pending));
  return versions;
}

/** 보고서를 둔 메일이 여럿이면(보통 하나) 마지막 판 번호가 가장 큰 것. 없으면 null. */
export function pickThreadReportHolder(beads: ReadonlyArray<SupervisorBead>): SupervisorBead | null {
  let best: SupervisorBead | null = null;
  let bestV = 0;
  for (const b of beads) {
    const v = Number(text(b.metadata?.[REPORT_VERSION_META_KEY]));
    if (Number.isFinite(v) && v > bestV) {
      best = b;
      bestV = v;
    }
  }
  return best;
}

/** 판의 문단 열쇠(칸 이름 + 글) — 앞 판과 견줘 바뀐 곳을 셀 때 쓴다. */
export function paragraphKeys(section: ReportSection): string[] {
  return [
    ...section.paragraphs.map((p) => `p:${p}`),
    ...section.choices.map((c) => `c:${c.name}. ${c.text}${c.recommended ? ' ★' : ''}`),
    ...section.images.map((i) => `i:${i}`),
  ];
}

/** 이 판에서 앞 판에 없던 문단(칸 이름 + 열쇠). 첫 판은 비어 있다(처음 쓴 판은 짚지 않는다). */
export function changedKeys(prev: ReportVersion | undefined, cur: ReportVersion): Set<string> {
  const out = new Set<string>();
  if (prev === undefined) return out;
  const before = new Map(prev.sections.map((s) => [s.name, new Set(paragraphKeys(s))]));
  for (const s of cur.sections) {
    const old = before.get(s.name === PREVIOUS_QUESTION ? PENDING_SECTION : s.name);
    for (const k of paragraphKeys(s)) if (old === undefined || !old.has(k)) out.add(`${s.name}\u0000${k}`);
  }
  return out;
}

/**
 * 고를 안을 메일 글에서 읽는다(답 버튼이 없는 옛 질문): 「A. …」·「B) …」로 시작하는 줄.
 * 안 이름 뒤 첫 문장만(「— 좋은 점 …」 앞까지) · ★ 는 추천.
 */
export function choicesFromBody(body: string): ReportChoice[] {
  const out: ReportChoice[] = [];
  const seen = new Set<string>();
  for (const line of splitAttachments(body).text.split('\n')) {
    const m = line.match(/^\s*(?:■\s*)?([A-Z])\s*[.)．]\s*(.+)$/);
    if (m?.[1] === undefined || m[2] === undefined || seen.has(m[1])) continue;
    seen.add(m[1]);
    const rec = m[2].includes('★');
    const t = m[2]
      .replace(/\s*★\s*(추천)?/g, ' ')
      .split(/\s[—–-]\s(?:좋은 점|아쉬운 점)/)[0]
      ?.trim() ?? '';
    out.push({ name: m[1], text: t, recommended: rec });
  }
  return out;
}

/**
 * 결정·질문 메일 제목에서 정할 것 한 줄: 「[결정] 시안선택: ca-x 메일함을 … — 어느 것으로」 →
 * 「메일함을 … — 어느 것으로」. 머리말·판정·카드 번호를 뗀다. 다른 모양이면 Re: 만 뗀 제목.
 */
export function pendingQuestion(subject: string): string {
  let s = subject.trim();
  for (;;) {
    const next = s.replace(/^(re|fw|fwd|답장|전달)\s*:\s*/i, '');
    if (next === s) break;
    s = next;
  }
  const m = s.match(/^\[(결정|질문)\]\s*[^:：]{1,20}[:：]\s*(?:[a-z]{2,4}-[a-z0-9]+\s+)?(.+)$/i);
  if (m?.[2] !== undefined) return m[2].trim();
  return s.replace(/^\[(결정|질문|알림|답장)\]\s*/, '').trim();
}

/** 묻는 메일(제목이 [결정]·[질문])인지. */
export function isQuestionSubject(subject: string): boolean {
  return /^(?:(?:re|답장)\s*:\s*)*\[(결정|질문)\]/i.test(subject.trim());
}
