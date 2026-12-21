import type { RunLane, RunSummary, SourceState } from 'gas-city-dashboard-shared';
import { Link } from 'react-router-dom';
import type { BadgeSeverity } from '../../attention/compose';
import { attentionListItemProps } from '../../attention/routeHighlight';
import { formatRelative } from '../../hooks/time';
import { RUN_LIST, phaseDisplayLabel } from '../../lib/ko/runs';
import type { RunRequest } from '../../runs/requestTitles';
import { runDetailHref } from '../../supervisor/runHref';

// 지금 진행 (ca-qsaiha.2): under the progress screen's main pack view, one
// line per run in flight — blocked runs first, then the rest in summary
// order. A line names the request the run carries (not the formula name),
// where it is, and when it last moved; the run's whole picture is one click
// away on the run-detail page. No stage ladder, counts or rig groups.

export function runsInFlight(source: SourceState<RunSummary>): RunLane[] {
  if (source.status === 'error') return [];
  const seen = new Set<string>();
  return [...source.data.blockedLanes, ...source.data.lanes].filter((lane) => {
    if (seen.has(lane.id)) return false;
    seen.add(lane.id);
    return true;
  });
}

export function RunRequestList({
  source,
  now,
  requests,
  attentionSeverity,
}: {
  source: SourceState<RunSummary>;
  now: number;
  requests: ReadonlyMap<string, RunRequest>;
  attentionSeverity?: (lane: RunLane) => BadgeSeverity | null;
}) {
  if (source.status === 'error') {
    return <p className="text-body text-accent">{RUN_LIST.unavailable(source.error)}</p>;
  }
  const lanes = runsInFlight(source);
  const partial = source.data.lanesPartial === true;
  return (
    <section aria-label={RUN_LIST.region} className="mt-8">
      <h2 className="text-label uppercase tracking-wider text-fg-muted">
        {RUN_LIST.heading(lanes.length)}
      </h2>
      {partial && <p className="mt-2 text-body text-warn">{RUN_LIST.partial}</p>}
      {lanes.length === 0 ? (
        !partial && <p className="mt-2 text-body text-fg-muted italic">{RUN_LIST.empty}</p>
      ) : (
        <ul className="mt-2 divide-y divide-rule border-y border-rule">
          {lanes.map((lane) => (
            <RunRequestRow
              key={lane.id}
              lane={lane}
              now={now}
              request={requests.get(lane.id) ?? null}
              severity={attentionSeverity?.(lane) ?? null}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function RunRequestRow({
  lane,
  now,
  request,
  severity,
}: {
  lane: RunLane;
  now: number;
  request: RunRequest | null;
  severity: BadgeSeverity | null;
}) {
  const { className: attentionClassName = '', ...attentionProps } =
    attentionListItemProps(severity);
  const blocked = lane.phase === 'blocked';
  return (
    <li
      {...attentionProps}
      className={`flex items-baseline gap-x-4 py-2 transition-colors duration-150 ease-out-quart ${attentionClassName}`}
    >
      <span
        className={`w-24 shrink-0 text-label uppercase tracking-wider ${
          blocked ? 'text-accent' : 'text-fg-muted'
        }`}
      >
        {blocked && <span aria-hidden="true">✕ </span>}
        {phaseDisplayLabel(lane.phaseLabel)}
      </span>
      <Link
        to={runDetailHref(lane.id, lane.scope)}
        className="focus-mark min-w-0 flex-1 truncate text-body text-fg hover:text-accent"
        title={request?.title ?? lane.title}
      >
        {request?.title ?? lane.title}
      </Link>
      <span className="hidden shrink-0 text-label text-fg-faint tnum sm:inline">
        {request === null ? lane.id : `${request.id} · ${lane.id}`}
      </span>
      <span
        className="w-16 shrink-0 text-right text-label text-fg-faint tnum tabular-nums"
        title={lane.updatedAt.status === 'available' ? lane.updatedAt.at : lane.updatedAt.error}
      >
        {lane.updatedAt.status === 'available' ? formatRelative(lane.updatedAt.at, now) : '·'}
      </span>
    </li>
  );
}
