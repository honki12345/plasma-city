import type { ReactNode } from 'react';
import { attachmentUrlForPath } from '../../lib/mailAttachments';
import { MAIL_REPORT as T } from '../../lib/ko/mail';
import { splitReportItems, type ReportArtifact, type ReportCard, type RequestReport as Report } from '../../lib/requestReport';
import { formatAbsolute } from './ThreadMessage';

/**
 * 요청마다 보고서 한 편(2026-12-21 훈기님 안 2 세 번째 정리본 + 마지막 고침 · ca-fhac1n).
 * 위에서 아래로: 정할 것(질문 · 답 버튼 · 늘 열린 글 칸) → 카드(조사 · 결정 · 결과물) → 주고받은 메일(접힘).
 * 정할 것·결정이 여럿이면 한 줄에 「·」로 잇지 않고 줄바꿈 목록으로 보인다.
 */
export function RequestReport({
  report,
  questions,
  answerSlot,
  mailCount,
  mail,
}: {
  report: Report;
  /** 지금 정할 것(질문 한 줄씩). 비면 「정할 것」 상자 대신 답장 칸만 맨 아래 카드 밑에 둔다. */
  questions: ReadonlyArray<string>;
  /** 답 버튼 · 글 칸 · 보내기. */
  answerSlot?: ReactNode;
  mailCount: number;
  /** 주고받은 메일 원문(접어 둠). */
  mail: ReactNode;
}) {
  const pending = questions.flatMap(splitReportItems);
  return (
    <article aria-label={T.region} className="space-y-4">
      <header>
        <h2 className="text-title font-semibold text-fg [overflow-wrap:anywhere]">{report.title}</h2>
        <p className="text-label text-fg-faint tnum">
          {T.meta(report.requestId, report.cards.length, formatAbsolute(report.updatedAt))}
        </p>
      </header>

      {pending.length > 0 && (
        // 정할 것은 보고서 맨 위(훈기님 마지막 고침).
        <section
          aria-label={T.pendingRegion}
          data-report-pending=""
          className="space-y-3 rounded-md border-2 border-accent bg-accent/[0.04] p-4"
        >
          <h3 className="text-body font-semibold text-fg">{T.pending}</h3>
          {pending.length === 1 ? (
            <p className="text-body text-fg [overflow-wrap:anywhere]">{pending[0]}</p>
          ) : (
            <ol className="list-decimal pl-5 space-y-1 text-body text-fg">
              {pending.map((q, i) => (
                <li key={`${i}:${q}`} className="[overflow-wrap:anywhere]">
                  {q}
                </li>
              ))}
            </ol>
          )}
          {answerSlot}
        </section>
      )}

      <ol aria-label={T.cardsRegion} className="space-y-3">
        {report.cards.map((card, i) => (
          <ReportCardView
            key={`${i}:${card.title}`}
            card={card}
            index={i + 1}
            current={!card.folded && i === lastActive(report.cards)}
          />
        ))}
      </ol>

      {pending.length === 0 && answerSlot !== undefined && (
        <section aria-label={T.replyRegion} className="space-y-3 rounded-md border border-rule p-4">
          {answerSlot}
        </section>
      )}

      <details className="group border-t border-rule pt-3" data-report-mail="">
        <summary className="cursor-pointer text-label text-fg-muted hover:text-fg focus-mark rounded-sm">
          {T.mail(mailCount)}
        </summary>
        <div className="pt-3">{mail}</div>
      </details>
    </article>
  );
}

function lastActive(cards: ReadonlyArray<ReportCard>): number {
  for (let i = cards.length - 1; i >= 0; i--) if (cards[i]?.folded === false) return i;
  return -1;
}

function ReportCardView({ card, index, current }: { card: ReportCard; index: number; current: boolean }) {
  return (
    <li
      data-report-card=""
      data-folded={card.folded ? 'true' : 'false'}
      className={[
        'rounded-md border p-4 space-y-2',
        card.folded ? 'border-rule bg-fg/[0.03] text-fg-muted' : 'border-rule bg-paper',
        current ? 'border-fg/40' : '',
      ].join(' ')}
    >
      <div className="flex items-baseline gap-2">
        <h3 className={`min-w-0 flex-1 text-body font-semibold [overflow-wrap:anywhere] ${card.folded ? 'text-fg-muted' : 'text-fg'}`}>
          {index}. {card.title}
        </h3>
        {card.folded && (
          <span className="shrink-0 rounded-sm border border-rule px-1.5 text-label text-fg-muted">
            {card.note === '' ? T.folded : T.foldedWith(card.note)}
          </span>
        )}
      </div>
      <dl className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1.5 text-body">
        <Row name={T.research} values={card.research} />
        <Row name={T.decision} values={card.decision} />
        {card.artifacts.length > 0 && (
          <>
            <dt className="text-fg-muted font-semibold">{T.artifacts}</dt>
            <dd>
              <ul className="space-y-0.5">
                {card.artifacts.map((a, i) => (
                  <li key={`${i}:${a.href}:${a.label}`} className="[overflow-wrap:anywhere]">
                    <ArtifactLink artifact={a} />
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}

/** 칸 하나. 항목이 하나면 한 줄, 여럿이면 줄바꿈 목록. 비면 칸을 뺀다. */
function Row({ name, values }: { name: string; values: ReadonlyArray<string> }) {
  if (values.length === 0) return null;
  return (
    <>
      <dt className="text-fg-muted font-semibold">{name}</dt>
      <dd className="min-w-0">
        {values.length === 1 ? (
          <p className="[overflow-wrap:anywhere]">{values[0]}</p>
        ) : (
          <ul className="list-disc pl-4 space-y-0.5">
            {values.map((v, i) => (
              <li key={`${i}:${v}`} className="[overflow-wrap:anywhere]">
                {v}
              </li>
            ))}
          </ul>
        )}
      </dd>
    </>
  );
}

function ArtifactLink({ artifact }: { artifact: ReportArtifact }) {
  const href = artifact.href.startsWith('/') ? attachmentUrlForPath(artifact.href) : artifact.href;
  if (href === null || href === '') return <span>{artifact.label}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-fg underline underline-offset-2 hover:opacity-80"
    >
      {artifact.label}
    </a>
  );
}
