import { useState, type ReactNode } from 'react';
import { attachmentUrlForPath } from '../../lib/mailAttachments';
import { MAIL_REPORT as T } from '../../lib/ko/mail';
import {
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
 * 위에서 아래로: (훈기님 차례면) 맨 위 띠 → 제목 · 「N번째로 고쳐 씀 · 바뀐 곳 N군데」 · 오른쪽 「판 1 · 판 2 …」 →
 * 칸마다 문단(이번에 바뀐 문단은 파란 줄) · 지금 정할 것은 고를 안 A·B·C …를 글로 · 그림은 있는 그대로(누르면 크게) →
 * 답 칸 → 주고받은 메일(접지 않고 목록).
 */
export function RequestReport({
  report,
  question,
  answerSlot,
  mailCount,
  mail,
}: {
  report: Report;
  /** 지금 정할 것 한 줄(훈기님 차례). 비면 맨 위 띠가 없고 답 칸은 맨 아래. */
  question: string;
  /** 답 버튼 · 글 칸 · 보내기. */
  answerSlot?: ReactNode;
  mailCount: number;
  /** 주고받은 메일(접지 않음). */
  mail: ReactNode;
}) {
  const latest = report.versions.length - 1;
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked === null || picked > latest ? latest : picked;
  const version = report.versions[index] as ReportVersion;
  const isLatest = index === latest;
  const changed = changedKeys(report.versions[index - 1], version);
  const pendingAt = isLatest && question !== '' ? pendingSectionIndex(version.sections) : -1;
  const answerInside = pendingAt >= 0 && answerSlot !== undefined;

  return (
    <article aria-label={T.region} className="space-y-4">
      {question !== '' && isLatest && (
        // 훈기님 차례 — 무엇을 고를지 맨 위 한 줄.
        <p
          data-report-turn=""
          className="rounded-md bg-accent px-4 py-2.5 text-body font-semibold text-surface [overflow-wrap:anywhere]"
        >
          {T.turn(question)}
        </p>
      )}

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
        {report.versions.length > 1 && (
          <nav aria-label={T.versionsNav} className="flex shrink-0 flex-wrap justify-end gap-1">
            {report.versions.map((v, i) => (
              <button
                key={v.v}
                type="button"
                onClick={() => setPicked(i)}
                aria-current={i === index ? 'true' : undefined}
                className={`rounded-full border px-2 py-0.5 text-label tnum focus-mark ${
                  i === index
                    ? 'border-changed bg-changed text-surface font-semibold'
                    : 'border-rule text-fg-muted hover:text-fg'
                }`}
              >
                {T.version(v.v)}
              </button>
            ))}
          </nav>
        )}
      </header>

      {!isLatest && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-rule bg-surface-tint px-3 py-2 text-body text-fg">
          <span className="min-w-0 flex-1">{T.oldVersion(version.v)}</span>
          <button
            type="button"
            onClick={() => setPicked(null)}
            className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80 focus-mark"
          >
            {T.backToLatest}
          </button>
        </p>
      )}

      <div className="space-y-5">
        {version.sections.map((section, i) => (
          <SectionView
            key={`${i}:${section.name}`}
            section={section}
            changed={changed}
            answer={answerInside && i === pendingAt ? answerSlot : undefined}
          />
        ))}
      </div>

      {!answerInside && isLatest && answerSlot !== undefined && (
        <section aria-label={T.replyRegion} className="space-y-3 rounded-md border border-rule p-4">
          {answerSlot}
        </section>
      )}

      <section aria-label={T.mailRegion} data-report-mail="" className="space-y-3 border-t border-rule pt-4">
        <h3 className="text-label font-semibold uppercase tracking-wider text-fg-faint">{T.mail(mailCount)}</h3>
        {mail}
      </section>
    </article>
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

  return (
    <section
      aria-label={section.name}
      data-report-section=""
      {...(pending ? { 'data-report-pending': '' } : {})}
      className={`space-y-2 ${pending ? 'rounded-md border-2 border-accent bg-accent/[0.03] p-4' : ''}`}
    >
      <h3 className={`text-body font-semibold ${pending ? 'text-accent' : 'text-fg'}`}>
        {section.name}
        {anyChanged && <ChangedTag />}
      </h3>
      {section.paragraphs.map((p, i) => (
        <Para key={`${i}:${p}`} changed={isChanged(`p:${p}`)}>
          <MailLinkedText text={p} beadPrefix={null} />
        </Para>
      ))}
      {section.choices.length > 0 && (
        <ol aria-label={T.choices} className="space-y-1">
          {section.choices.map((c) => (
            <li
              key={`${c.name}:${c.text}`}
              data-report-choice={c.name}
              className={`flex gap-2 rounded-sm px-2 py-1 text-body ${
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
    </section>
  );
}

function Para({ changed, children }: { changed: boolean; children: ReactNode }) {
  return (
    <p
      {...(changed ? { 'data-report-changed': '' } : {})}
      className={`text-body text-fg [overflow-wrap:anywhere] ${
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
