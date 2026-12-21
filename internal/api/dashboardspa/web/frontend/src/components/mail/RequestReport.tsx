import { useState, type ReactNode } from 'react';
import { attachmentUrlForPath } from '../../lib/mailAttachments';
import { MAIL_REPORT as T } from '../../lib/ko/mail';
import {
  CORE_SECTION,
  ORIGINAL_SECTION,
  PENDING_SECTION,
  REQUEST_SOURCE,
  RESEARCH_SOURCE,
  changedKeys,
  paragraphKeys,
  pendingSectionIndex,
  type ReportSection,
  type ReportVersion,
  type RequestReport as Report,
} from '../../lib/requestReport';
import { ImageLightbox, type LightboxImage } from './ImageLightbox';
import { MailLinkedText } from './MailLinkedText';

/**
 * 요청마다 보고서 한 장 — 늘 최신인 문서(2026-12-21 훈기님 A안 · ca-brxoax).
 * 위에서 아래로: 제목 · 「N번째로 고쳐 씀 · 바뀐 곳 N군데」 →
 * 칸마다 문단(이번에 바뀐 문단은 파란 줄) · 지금 정할 것은 고를 안 A·B·C …를 글로 · 그림은 있는 그대로(누르면 크게) →
 * 답 칸 → 주고받은 메일(목록은 보이고 각 메일은 접힘 · 「주고받은 메일 N통」 머리 글은 뺀다 — 2026-12-21 훈기님 · ca-01zasd).
 * 「핵심」 칸은 다른 칸 순서와 상관없이 제목 바로 아래 맨 위에 눈에 띄게(굵은 큰 글씨 · 옅은 바탕 상자),
 * 「원문」 칸은 접어 둔다(「원문 보기」 · 기본 닫힘). 칸 제목은 본문보다 크게, 본문은 넓은 줄 간격으로 약 70자 폭.
 * 옛 판 보기는 없다(2026-12-21 훈기님 「판 히스토리 남겨둘 필요 없음」) — 앞 판은 바뀐 곳 짚기에만 쓴다.
 * 맨 위 「훈기님 차례 — …」 띠는 뺐다(2026-12-21 훈기님 · ca-jgi5o6) — 정할 것은 「지금 정할 것」 칸(굵은 테두리 · 답 칸)이 보여 준다.
 */
export function RequestReport({
  report,
  question,
  answerSlot,
  mail,
}: {
  report: Report;
  /** 지금 정할 것 한 줄(훈기님 차례). 있으면 답 칸이 「지금 정할 것」 칸 안에, 비면 맨 아래. */
  question: string;
  /** 답 버튼 · 글 칸 · 보내기. */
  answerSlot?: ReactNode;
  /** 주고받은 메일 목록. */
  mail: ReactNode;
}) {
  const latest = report.versions.length - 1;
  const version = report.versions[latest] as ReportVersion;
  const changed = changedKeys(report.versions[latest - 1], version);
  const pendingAt = question !== '' ? pendingSectionIndex(version.sections) : -1;
  const answerInside = pendingAt >= 0 && answerSlot !== undefined;
  const firstAt = pendingAt >= 0 ? pendingAt : version.sections.findIndex((s) => s.name === PENDING_SECTION);
  // 「핵심」 칸은 맨 위로 뺀다(답 칸이 붙을 칸이면 제자리에 둔다).
  const coreAt = version.sections.findIndex(
    (s, i) => s.name === CORE_SECTION && !(answerInside && i === pendingAt),
  );
  const core = coreAt >= 0 ? version.sections[coreAt] : undefined;
  // 답변 대상은 저장 순서로 먼저 고르고 표시 순서만 바꾼다.
  const detailOrder = version.sections.map((_, i) => i).filter((i) => i !== coreAt && i !== firstAt);
  if (firstAt >= 0 && firstAt !== coreAt) detailOrder.unshift(firstAt);

  return (
    <article data-request-report="" aria-label={T.region} className="scroll-mt-4 space-y-6">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-title font-semibold text-fg [overflow-wrap:anywhere]">{report.title}</h2>
          {!report.derived && (
            <p className="text-label text-fg-muted">
              {version.v <= 1 ? (
                T.firstVersion
              ) : (
                <>
                  {T.rewritten(version.v)}
                  {' · '}
                  <span className="font-semibold text-changed">{T.changedCount(changed.size)}</span>
                </>
              )}
            </p>
          )}
        </div>
      </header>

      {core !== undefined && <CoreView section={core} changed={changed} />}

      <div className="space-y-8">
        {detailOrder.map((i) => {
          const section = version.sections[i] as ReportSection;
          return (
            <SectionView
              key={`${i}:${section.name}`}
              section={section}
              changed={changed}
              answer={answerInside && i === pendingAt ? answerSlot : undefined}
            />
          );
        })}
      </div>

      {!answerInside && answerSlot !== undefined && (
        <section aria-label={T.replyRegion} className="space-y-3 rounded-md border border-rule p-4">
          {answerSlot}
        </section>
      )}

      <section aria-label={T.mailRegion} data-report-mail="" className="border-t border-rule pt-4">
        {mail}
      </section>
    </article>
  );
}

/** 「핵심」 칸: 제목 바로 아래, 옅은 바탕 상자에 굵은 큰 글씨. */
function CoreView({ section, changed }: { section: ReportSection; changed: ReadonlySet<string> }) {
  const isChanged = (key: string) => changed.has(`${section.name}\u0000${key}`);
  return (
    <section
      aria-label={section.name}
      data-report-core=""
      className="space-y-2 rounded-md border border-accent/30 bg-accent/[0.06] px-5 py-4"
    >
      {section.paragraphs.map((p, i) => (
        <p
          key={`${i}:${p}`}
          {...(isChanged(`p:${p}`) ? { 'data-report-changed': '' } : {})}
          className={`max-w-prose text-lg font-semibold leading-relaxed text-fg [overflow-wrap:anywhere] ${
            isChanged(`p:${p}`) ? 'border-l-4 border-changed pl-3' : ''
          }`}
        >
          <MailLinkedText text={p} beadPrefix={null} />
        </p>
      ))}
    </section>
  );
}

function SectionView({
  section,
  changed,
  answer,
}: {
  section: ReportSection;
  changed: ReadonlySet<string>;
  answer: ReactNode | undefined;
}) {
  const isChanged = (key: string) => changed.has(`${section.name}\u0000${key}`);
  const keys = paragraphKeys(section);
  const anyChanged = keys.some(isChanged);
  const pending = answer !== undefined;
  const images: LightboxImage[] = section.images.flatMap((path) => {
    const url = path.startsWith('/') ? attachmentUrlForPath(path) : /^https?:\/\//.test(path) ? path : null;
    return url === null ? [] : [{ url, path }];
  });
  const [open, setOpen] = useState<number | null>(null);
  const source = section.name === REQUEST_SOURCE || section.name === RESEARCH_SOURCE;
  const folded = (section.name === ORIGINAL_SECTION || source) && !pending;

  const body = (
    <>
      {section.paragraphs.map((p, i) => (
        <Para key={`${i}:${p}`} changed={isChanged(`p:${p}`)}>
          <MailLinkedText text={p} beadPrefix={null} />
        </Para>
      ))}
      {section.choices.length > 0 && (
        <ol aria-label={T.choices} className="max-w-prose space-y-1">
          {section.choices.map((c) => (
            <li
              key={`${c.name}:${c.text}`}
              data-report-choice={c.name}
              className={`flex gap-2 rounded-sm px-2 py-1 text-body leading-relaxed ${
                isChanged(`c:${c.name}. ${c.text}${c.recommended ? ' ★' : ''}`)
                  ? 'border-l-4 border-changed bg-changed/[0.06]'
                  : c.recommended
                    ? 'bg-fg/[0.04]'
                    : ''
              }`}
            >
              <span className="shrink-0 font-semibold text-fg">{c.name}.</span>
              <span className="min-w-0 flex-1 text-fg [overflow-wrap:anywhere]">
                {c.text}
                {c.recommended && <span className="ml-1.5 font-semibold text-accent">{T.recommended}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {images.length > 0 && (
        <ul aria-label={T.images} className="flex flex-wrap gap-2">
          {images.map((img, i) => (
            <li key={img.path}>
              <button
                type="button"
                onClick={() => setOpen(i)}
                title={T.imageOpen}
                className={`block overflow-hidden rounded-sm border bg-paper focus-mark ${
                  isChanged(`i:${img.path}`) ? 'border-2 border-changed' : 'border-rule'
                }`}
              >
                <img
                  src={img.url}
                  alt={T.imageAlt(i + 1)}
                  loading="lazy"
                  className={`block w-auto object-contain ${images.length === 1 ? 'max-h-72 max-w-full' : 'max-h-40 max-w-[16rem]'}`}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {answer}
      {open !== null && (
        <ImageLightbox images={images} index={open} onIndexChange={setOpen} onClose={() => setOpen(null)} />
      )}
    </>
  );

  return (
    <section
      aria-label={section.name}
      data-report-section=""
      {...(pending ? { 'data-report-pending': '' } : {})}
      className={`space-y-3 ${pending ? 'rounded-md border-2 border-accent bg-accent/[0.03] p-4' : ''}`}
    >
      {folded ? (
        // 「원문」은 접어 둔다(기본 닫힘) — 정리한 「요청」 칸을 먼저 읽는다.
        <details data-report-original="" className="space-y-3">
          <summary className="cursor-pointer select-none text-body font-semibold text-fg-muted hover:text-fg focus-mark rounded-sm">
            {source ? `${section.name} 보기` : T.originalShow}
            {anyChanged && <ChangedTag />}
          </summary>
          <div className="space-y-3 pt-3">{body}</div>
        </details>
      ) : (
        <>
          <h3 className={`text-lg font-semibold ${pending ? 'text-accent' : 'text-fg'}`}>
            {section.name}
            {anyChanged && <ChangedTag />}
          </h3>
          {body}
        </>
      )}
    </section>
  );
}

function Para({ changed, children }: { changed: boolean; children: ReactNode }) {
  return (
    <p
      {...(changed ? { 'data-report-changed': '' } : {})}
      className={`max-w-prose text-body leading-relaxed text-fg [overflow-wrap:anywhere] ${
        changed ? 'border-l-4 border-changed bg-changed/[0.06] py-1 pl-3' : ''
      }`}
    >
      {children}
    </p>
  );
}

function ChangedTag() {
  return (
    <span className="ml-2 rounded-sm bg-changed px-1.5 py-0.5 align-middle text-label font-semibold text-surface">
      {T.changedTag}
    </span>
  );
}
