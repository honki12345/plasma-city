// 요청마다 보고서 한 편(2026-12-21 훈기님 안 2 세 번째 정리본 · ca-fhac1n).
//
// 메일 스레드가 요청 카드(inbox.workflow 가 있는 카드)에 딸려 있으면, 메일을 한 통씩 읽는 대신
// 그 요청의 보고서 한 편을 위에서 아래로 읽는다:
//   맨 위   정할 것(질문 · 답 버튼 · 글 칸) — 정할 것이 여럿이면 줄바꿈 목록
//   가운데 카드 — 한 방향의 일은 카드 한 장. 칸은 「조사 · 결정 · 결과물」, 칸마다 요약 한두 줄.
//           방향이 바뀐 답장이면 앞 카드는 접히고(멈춤) 아래에 새 카드가 붙는다.
//   맨 아래 주고받은 메일(접힘)
//
// 카드는 묻고 답하는 담당이 요청 카드 metadata `report.cards`(JSON 배열)에 적는다 — 같은 방향인지
// 다른 방향인지는 답장을 받은 담당이 정한다(대시보드가 메일 글에서 짐작하지 않는다):
//   [{"title":"메일함 화면 배치 바꾸기","state":"folded","note":"다른 방향으로",
//     "research":["지금 메일함은 일마다 메일 한 통"],"decision":["A·B·C 세 안 모두 쓰지 않음"],
//     "artifacts":[{"label":"시안 그림 4장","href":"/path/a.png"}]}, …]
// `report.cards`가 없으면 지금 카드에 이미 적힌 기록으로 카드 한 장을 그린다:
//   조사 = 단계 카드 evidence.cause · 결정 = inbox.scope · 결과물 = 시안 그림(evidence.design)·PR·inbox.result.

import type { SupervisorBead } from '../supervisor/beadReads';

export const REPORT_CARDS_META_KEY = 'report.cards';
export const REQUEST_WORKFLOW_META_KEY = 'inbox.workflow';

export interface ReportArtifact {
  label: string;
  /** 누르면 여는 주소·파일 경로(없으면 글만). */
  href: string;
}

export interface ReportCard {
  title: string;
  /** 멈춘(다른 방향으로 넘어간) 카드 — 흐리게, 칸은 그대로 보인다. */
  folded: boolean;
  /** 멈춘 까닭 한 마디(「다른 방향으로」). */
  note: string;
  research: string[];
  decision: string[];
  artifacts: ReportArtifact[];
}

export interface RequestReport {
  requestId: string;
  title: string;
  updatedAt: string;
  cards: ReportCard[];
}

const OPEN_BRACKETS = '「『(（[【<〈';
const CLOSE_BRACKETS = '」』)）]】>〉';

/**
 * 한 칸에 이어 쓴 여러 항목을 줄마다 하나로 나눈다(2026-12-21 훈기님: 결정·정할 것이 여러 개면
 * 한 줄에 「·」로 잇지 말고 줄바꿈 목록). 줄바꿈과 괄호 밖의 「 · 」에서 나누고, 「조사 · 결정」처럼
 * 괄호 안의 「·」는 그대로 둔다. 앞의 「- 」·「• 」 목록 표시는 뗀다.
 */
export function splitReportItems(text: string): string[] {
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    let depth = 0;
    let cur = '';
    const line = rawLine;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i] ?? '';
      if (OPEN_BRACKETS.includes(ch)) depth++;
      else if (CLOSE_BRACKETS.includes(ch) && depth > 0) depth--;
      if (depth === 0 && ch === '·' && line[i - 1] === ' ' && line[i + 1] === ' ') {
        out.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    out.push(cur);
  }
  return out
    .map((s) => s.trim().replace(/^[-•*]\s+/, '').trim())
    .filter((s) => s.length > 0);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function items(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => splitReportItems(text(v)));
  return splitReportItems(text(value));
}

function artifactLabel(href: string): string {
  if (/\/pull\/\d+/.test(href)) return `PR #${href.match(/\/pull\/(\d+)/)?.[1] ?? ''}`;
  if (/\.(png|jpe?g|gif|webp)$/i.test(href)) return '시안 그림';
  return href;
}

function artifacts(value: unknown): ReportArtifact[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const out: ReportArtifact[] = [];
  for (const raw of list) {
    if (typeof raw === 'string') {
      for (const item of splitReportItems(raw)) {
        const looksLikeLink = /^(https?:\/\/|\/)/.test(item);
        out.push({ label: looksLikeLink ? artifactLabel(item) : item, href: looksLikeLink ? item : '' });
      }
      continue;
    }
    if (raw === null || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const href = text(r.href) || text(r.url);
    const label = text(r.label) || (href === '' ? '' : artifactLabel(href));
    if (label !== '') out.push({ label, href });
  }
  return out;
}

/** 요청 카드 `report.cards`를 읽는다. 없거나 모양이 틀리면 null(지금 기록으로 한 장). */
export function parseReportCards(
  metadata: Readonly<Record<string, string>> | undefined | null,
): ReportCard[] | null {
  const raw = metadata?.[REPORT_CARDS_META_KEY];
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const cards: ReportCard[] = [];
  for (const entry of parsed) {
    if (entry === null || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const title = text(e.title);
    if (title === '') continue;
    const state = text(e.state);
    cards.push({
      title,
      folded: state === 'folded' || state === '멈춤',
      note: text(e.note),
      research: items(e.research),
      decision: items(e.decision),
      artifacts: artifacts(e.artifacts),
    });
  }
  return cards.length > 0 ? cards : null;
}

/** 요청 카드인지(인박스 순서표가 딸린 카드이거나 담당이 보고서 카드를 적은 카드). */
export function isRequestCard(card: SupervisorBead | null | undefined): card is SupervisorBead {
  const meta = card?.metadata;
  if (meta === undefined) return false;
  return text(meta[REQUEST_WORKFLOW_META_KEY]) !== '' || text(meta[REPORT_CARDS_META_KEY]) !== '';
}

function newestFirst(steps: ReadonlyArray<SupervisorBead>): SupervisorBead[] {
  const at = (b: SupervisorBead) => b.updated_at ?? b.created_at;
  return [...steps].sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
}

function firstMeta(beads: ReadonlyArray<SupervisorBead>, key: string): string {
  for (const b of beads) {
    const v = text(b.metadata?.[key]);
    if (v !== '') return v;
  }
  return '';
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

/** `report.cards`가 없을 때: 요청 카드와 단계 카드에 이미 적힌 기록으로 카드 한 장. */
export function derivedReportCard(
  request: SupervisorBead,
  steps: ReadonlyArray<SupervisorBead>,
): ReportCard {
  const ordered = newestFirst(steps);
  const all = [request, ...ordered];
  const title =
    text(request.metadata?.['inbox.result_title']) ||
    firstMeta(ordered, 'ask.what') ||
    request.title;
  const research = uniqueMeta(ordered, 'evidence.cause').flatMap(splitReportItems);
  const decision = splitReportItems(firstMeta(all, 'inbox.scope'));
  const found: ReportArtifact[] = [];
  const seen = new Set<string>();
  const add = (label: string, href: string) => {
    const key = href || label;
    if (key === '' || seen.has(key)) return;
    seen.add(key);
    found.push({ label, href });
  };
  for (const design of uniqueMeta(all, 'evidence.design')) add('시안 그림', design);
  const prs = [...uniqueMeta(all, 'evidence.pr'), text(request.external_ref)].filter((v) =>
    /^https?:\/\//.test(v),
  );
  for (const pr of prs) add(artifactLabel(pr), pr);
  for (const result of splitReportItems(text(request.metadata?.['inbox.result']))) add(result, '');
  return { title, folded: false, note: '', research, decision, artifacts: found };
}

export function buildRequestReport(
  request: SupervisorBead,
  steps: ReadonlyArray<SupervisorBead>,
): RequestReport {
  const cards = parseReportCards(request.metadata) ?? [derivedReportCard(request, steps)];
  return {
    requestId: request.id,
    title: text(request.metadata?.['inbox.result_title']) || cards[cards.length - 1]?.title || request.title,
    updatedAt: request.updated_at ?? request.created_at,
    cards,
  };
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
  return s.replace(/^\[(결정|질문)\]\s*/, '').trim();
}

/** 묻는 메일(제목이 [결정]·[질문])인지. */
export function isQuestionSubject(subject: string): boolean {
  return /^(?:(?:re|답장)\s*:\s*)*\[(결정|질문)\]/i.test(subject.trim());
}
