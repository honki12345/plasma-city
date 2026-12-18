import { Fragment, useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { WorkflowRulesResponse } from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow, getActiveCity } from '../../api/cityBase';
import { useCachedData } from '../../hooks/useCachedData';
import { MAIL_PROGRESS } from '../../lib/ko/mail';
import { mailCardIds } from '../../lib/mailLinks';
import {
  mailProgress,
  runInfosOf,
  type MailProgress,
  type MailProgressDot,
} from '../../requests/model';
import { supervisorApi } from '../../supervisor/client';

interface MailLike {
  id: string;
  subject: string;
  body: string;
}

/**
 * 「진행 단계」 at the top of an opened mail: the request's 7 lanes as dots
 * (지난 파랑 · 건너뜀 점선 · 지금 자주 · 아직 회색, round count in the dot).
 * Read-only; the whole line opens the request in the cards tab. Hidden when
 * the mail names no card that belongs to a workflow run.
 */
export function MailProgressLine({ message }: { message: MailLike }) {
  const ids = useMemo(() => mailCardIds(message), [message]);
  if (ids.length === 0) return null;
  return <MailProgressFetch ids={ids} />;
}

function MailProgressFetch({ ids }: { ids: readonly string[] }) {
  const cityKey = getActiveCity() ?? 'no-city';
  // Same read (and cache key) as the cards tab, so opening one after the other reads once.
  const rules = useCachedData<WorkflowRulesResponse>(`requests:runs:${cityKey}`, () =>
    supervisorApi().workflowRules(activeCityOrThrow('read workflow runs')),
  );
  const progress = useMemo(
    () => (rules.data === undefined ? null : mailProgress(ids, runInfosOf(rules.data))),
    [ids, rules.data],
  );
  if (progress === null) return null;
  return <MailProgressView progress={progress} />;
}

const DOT_CLASS: Record<MailProgressDot['state'], string> = {
  done: 'bg-done text-white',
  skip: 'border-2 border-dashed border-fg-faint/70 bg-surface',
  now: 'bg-late text-white ring-4 ring-late/25',
  todo: 'border-2 border-fg-faint/50 bg-surface',
};

const NAME_CLASS: Record<MailProgressDot['state'], string> = {
  done: 'text-fg',
  skip: 'text-fg-faint',
  now: 'text-late font-bold',
  todo: 'text-fg-faint',
};

export function MailProgressView({ progress }: { progress: MailProgress }) {
  return (
    <Link
      to={`/beads?bead=${encodeURIComponent(progress.requestId)}`}
      aria-label={MAIL_PROGRESS.open(progress.requestId)}
      title={MAIL_PROGRESS.open(progress.requestId)}
      data-testid="mail-progress"
      className="block rounded-md border-2 border-done bg-done/5 px-3 pb-2 pt-2 hover:bg-done/10 focus-mark"
    >
      <span className="mb-2 block text-label text-fg-muted">
        {MAIL_PROGRESS.label} · {MAIL_PROGRESS.hint}
      </span>
      <ol className="flex items-start">
        {progress.dots.map((dot, i) => {
          const next = progress.dots[i + 1];
          return (
            <Fragment key={dot.name}>
              <li
                className="flex w-14 shrink-0 flex-col items-center text-center text-[11px] leading-tight"
                data-progress-state={dot.state}
                aria-label={MAIL_PROGRESS.dotAria(
                  dot.name,
                  MAIL_PROGRESS.state[dot.state] ?? '',
                  dot.note,
                )}
              >
                <span
                  aria-hidden="true"
                  className={`mb-1 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-extrabold ${DOT_CLASS[dot.state]}`}
                >
                  {dot.rounds ?? ''}
                </span>
                <span className={NAME_CLASS[dot.state]}>{dot.name}</span>
                {dot.note !== undefined && (
                  <span className="text-[10px] font-semibold text-fg-muted">{dot.note}</span>
                )}
              </li>
              {next !== undefined && (
                <li
                  aria-hidden="true"
                  className={`mt-[7px] h-0.5 min-w-2 flex-1 ${
                    next.state === 'todo' ? 'bg-rule' : 'bg-done'
                  }`}
                />
              )}
            </Fragment>
          );
        })}
      </ol>
    </Link>
  );
}
