import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PC_EVENT_PREFIX } from 'gas-city-dashboard-shared';
import type {
  Bead,
  WorkflowBeadResponse,
  WorkflowRulesResponse,
  WorkflowSnapshotResponse,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow, getActiveCity } from '../api/cityBase';
import { buildWorkflowContext } from '../attention/beadsNeedingAttention';
import { useAttentionModel } from '../attention/context';
import { beadIdFromHref } from '../components/beads/BeadAttentionPanel';
import { useNow } from '../contexts/NowContext';
import { useCachedData } from '../hooks/useCachedData';
import { useGcEventRefresh } from '../hooks/useGcEvents';
import { ATTENTION } from '../lib/ko/attention';
import { REQUESTS } from '../lib/ko/requests';
import { fetchSupervisorBead, listSupervisorBeads } from '../supervisor/beadReads';
import { supervisorApi } from '../supervisor/client';
import { listSupervisorSessions } from '../supervisor/sessionReads';
import { parseRuleList } from '../workflowRules/model';
import {
  buildPath,
  buildRequestBoard,
  doneTodayIds,
  evidenceOf,
  isFailingVerdict,
  isRequestCard,
  kstClock,
  memberMeta,
  nextAfter,
  phaseWord,
  prShort,
  primaryMember,
  readOpenParam,
  readStepParam,
  requestIdOf,
  roleName,
  verdictPlain,
  writeBoardParams,
  type DotKind,
  type LaneState,
  type PathItem,
  type PathMember,
  type RequestMark,
  type RequestView,
  type RunInfo,
  type SelectedStep,
} from './model';

// Same fetch (and cache key) as the kanban board's default view, so switching
// between the two never reads twice.
const BOARD_REFRESH_COALESCE_MS = 10_000;
const MAX_CLOSED_FETCH = 10;
const MAX_RUN_SNAPSHOTS = 3;

type Snapshot =
  | { state: 'loading'; ver: string }
  | { state: 'ok'; ver: string; beads: WorkflowBeadResponse[] }
  | { state: 'error'; ver: string };

/** The cards tab, read by request: what is stuck, where and why; then the road it took. */
export function RequestsBoard() {
  const city = getActiveCity();
  const cityKey = city ?? 'no-city';
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const beadParam = searchParams.get('bead')?.trim() || null;
  const attention = useAttentionModel();

  const board = useCachedData(`beads:board:${cityKey}::open:work:requests`, () =>
    listSupervisorBeads({ includeClosed: false, includeAutoRecords: false, includeSteps: false }),
  );
  const sessions = useCachedData(`sessions:${cityKey}`, listSupervisorSessions);
  const rules = useCachedData<WorkflowRulesResponse>(`requests:runs:${cityKey}`, () =>
    supervisorApi().workflowRules(activeCityOrThrow('read workflow runs')),
  );
  const refreshBoard = board.refresh;
  const refreshRuns = rules.refresh;
  useGcEventRefresh(
    [PC_EVENT_PREFIX.bead],
    () => {
      void refreshBoard();
      void refreshRuns();
    },
    { coalesceMs: BOARD_REFRESH_COALESCE_MS },
  );

  // Minute resolution is enough for 「N분째」; the app clock ticks every second.
  const now = useNow();
  const nowMs = Math.floor(now / 60_000) * 60_000;

  const runs = useMemo<RunInfo[]>(() => {
    const out: RunInfo[] = [];
    for (const f of rules.data?.formulas ?? []) {
      const list = parseRuleList(f.rules);
      for (const card of f.cards ?? []) out.push({ card, steps: f.steps ?? [], rules: list });
    }
    return out;
  }, [rules.data]);
  const context = useMemo(
    () =>
      board.data?.context === undefined
        ? undefined
        : buildWorkflowContext(board.data.context, board.data.contextComplete === true),
    [board.data],
  );
  const requests = useMemo(() => (board.data?.items ?? []).filter(isRequestCard), [board.data]);
  const openIds = useMemo(() => new Set(requests.map((r) => r.id)), [requests]);
  const doneIds = useMemo(
    () => doneTodayIds(runs, openIds, context, nowMs),
    [runs, openIds, context, nowMs],
  );
  const sessionItems = useMemo(
    () =>
      sessions.data === undefined || sessions.data.partial === true
        ? undefined
        : (sessions.data.items ?? []),
    [sessions.data],
  );

  // Closed request cards (done today): one small read each, at most a handful.
  const [closedBeads, setClosedBeads] = useState<ReadonlyMap<string, Bead>>(new Map());
  const wantedClosed = useMemo(() => {
    const ids = doneIds.slice(0, MAX_CLOSED_FETCH);
    if (beadParam !== null && !openIds.has(requestIdOf(beadParam)))
      ids.push(requestIdOf(beadParam));
    return [...new Set(ids)];
  }, [doneIds, beadParam, openIds]);
  useEffect(() => {
    const missing = wantedClosed.filter((id) => !closedBeads.has(id));
    if (missing.length === 0) return;
    let live = true;
    void Promise.all(missing.map((id) => fetchSupervisorBead(id).catch(() => null))).then(
      (beads) => {
        if (!live) return;
        setClosedBeads((prev) => {
          const next = new Map(prev);
          for (const b of beads) if (b !== null) next.set(b.id, b);
          return next;
        });
      },
    );
    return () => {
      live = false;
    };
  }, [wantedClosed, closedBeads]);

  const model = useMemo(
    () =>
      buildRequestBoard(
        requests,
        { context, sessions: sessionItems, nowMs, runs },
        doneIds,
        closedBeads,
      ),
    [requests, context, sessionItems, nowMs, runs, doneIds, closedBeads],
  );
  const allViews = useMemo(() => [...model.blocked, ...model.moving, ...model.done], [model]);

  // ?bead=<request> opens that request; any other card goes to the kanban detail.
  // ?open=<request> (repeated) and ?step=<request>|<step key> keep the opened
  // requests and the step record beside them in the address, so a page reload
  // (a new build after a restart reloads the page) comes back the same.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const ids = new Set(readOpenParam(searchParams));
    if (beadParam !== null) ids.add(requestIdOf(beadParam));
    return ids;
  });
  const loaded = board.data !== undefined && rules.data !== undefined;
  useEffect(() => {
    if (beadParam === null || !loaded) return;
    const id = requestIdOf(beadParam);
    if (allViews.some((v) => v.id === id)) {
      setExpanded((prev) => (prev.has(id) ? prev : new Set([...prev, id])));
      return;
    }
    if (closedBeads.has(id) || !wantedClosed.includes(id)) {
      navigate(`/beads?view=board&bead=${encodeURIComponent(beadParam)}`, { replace: true });
    }
  }, [beadParam, loaded, allViews, closedBeads, wantedClosed, navigate]);

  // A done request the param points at (not today) still reads from its runs.
  const extraDone = useMemo(() => {
    if (beadParam === null) return [];
    const id = requestIdOf(beadParam);
    if (allViews.some((v) => v.id === id)) return [];
    const bead = closedBeads.get(id);
    if (bead === undefined || !isRequestCard(bead)) return [];
    return buildRequestBoard(
      [],
      { context, sessions: sessionItems, nowMs, runs },
      [id],
      closedBeads,
    ).done;
  }, [beadParam, allViews, closedBeads, context, sessionItems, nowMs, runs]);

  // Run snapshots (step beads with notes · evidence · who) for expanded requests.
  const [snapshots, setSnapshots] = useState<ReadonlyMap<string, Snapshot>>(new Map());
  const wantedRuns = useMemo(() => {
    const out: Array<{ root: string; ver: string }> = [];
    for (const view of [...allViews, ...extraDone]) {
      if (!expanded.has(view.id)) continue;
      for (const run of view.runs.slice(-MAX_RUN_SNAPSHOTS)) {
        out.push({ root: run.card.root, ver: run.card.updated_at ?? '' });
      }
    }
    return out;
  }, [allViews, extraDone, expanded]);
  useEffect(() => {
    const stale = wantedRuns.filter((w) => snapshots.get(w.root)?.ver !== w.ver);
    if (stale.length === 0 || city === null) return;
    setSnapshots((prev) => {
      const next = new Map(prev);
      for (const w of stale) next.set(w.root, { state: 'loading', ver: w.ver });
      return next;
    });
    for (const w of stale) {
      supervisorApi()
        .workflowRun(city, w.root)
        .then((snap: WorkflowSnapshotResponse) =>
          setSnapshots((prev) =>
            new Map(prev).set(w.root, { state: 'ok', ver: w.ver, beads: snap.beads ?? [] }),
          ),
        )
        .catch(() =>
          setSnapshots((prev) => new Map(prev).set(w.root, { state: 'error', ver: w.ver })),
        );
    }
    // snapshots is read only to find stale entries; writing it must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedRuns, city]);

  const [selected, setSelected] = useState<SelectedStep | null>(() => readStepParam(searchParams));
  // Written only from the operator's own clicks (replace, no history entry),
  // never from an effect: the ?bead= redirect to the kanban must not race it.
  const showOpened = (nextExpanded: ReadonlySet<string>, nextSelected: SelectedStep | null) => {
    setExpanded(nextExpanded);
    setSelected(nextSelected);
    setSearchParams((prev) => writeBoardParams(prev, nextExpanded, nextSelected), {
      replace: true,
    });
  };

  const mailTitle = (id: string | undefined) =>
    id === undefined ? undefined : context?.byId.get(id)?.title;

  const pathFor = (view: RequestView) => {
    const beads = new Map<string, WorkflowBeadResponse>();
    for (const run of view.runs) {
      const snap = snapshots.get(run.card.root);
      if (snap?.state === 'ok') for (const b of snap.beads) beads.set(b.id, b);
    }
    return buildPath({
      request: view.bead,
      requestId: view.id,
      runs: view.runs,
      beads,
      view,
    });
  };
  const snapStateOf = (view: RequestView): 'loading' | 'ok' | 'error' => {
    const states = view.runs
      .slice(-MAX_RUN_SNAPSHOTS)
      .map((r) => snapshots.get(r.card.root)?.state ?? 'loading');
    if (states.includes('error')) return 'error';
    return states.includes('loading') ? 'loading' : 'ok';
  };

  const selectedView =
    selected === null
      ? undefined
      : [...allViews, ...extraDone].find((v) => v.id === selected.request);
  const selectedPath = selectedView === undefined ? [] : pathFor(selectedView);
  const selectedItem = selectedPath.find((i) => i.key === selected?.key);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) {
      next.delete(id);
      showOpened(next, selected?.request === id ? null : selected);
    } else {
      next.add(id);
      showOpened(next, selected);
    }
  };

  const nonRequestAttention = attention.byDomain.beads.items.filter((item) => {
    if (item.severity === 'unavailable') return false;
    const id = beadIdFromHref(item.href);
    return id !== null && !openIds.has(requestIdOf(id));
  }).length;

  const renderRows = (views: readonly RequestView[]) =>
    views.map((view) => (
      <RequestRow
        key={view.id}
        view={view}
        open={expanded.has(view.id)}
        onToggle={() => toggle(view.id)}
        path={expanded.has(view.id) ? pathFor(view) : []}
        pathState={expanded.has(view.id) ? snapStateOf(view) : 'ok'}
        selectedKey={selected?.request === view.id ? selected.key : null}
        onSelect={(key) =>
          showOpened(
            expanded,
            selected?.request === view.id && selected.key === key
              ? null
              : { request: view.id, key },
          )
        }
        mailTitle={mailTitle}
      />
    ));

  return (
    <section className="flex items-start gap-0">
      <div className="min-w-0 flex-1 pr-2">
        <h1 className="text-headline font-semibold text-fg">{REQUESTS.title}</h1>
        {!loaded ? (
          <p className="mt-2 text-body text-fg-muted italic">{REQUESTS.loading}</p>
        ) : (
          <p className="mt-1.5 mb-5 text-body text-fg-muted" data-testid="requests-summary">
            {REQUESTS.summaryOpen} <b className="text-fg">{model.counts.open}</b>{' '}
            {REQUESTS.summaryOf}{' '}
            <b className="font-extrabold text-warn">
              {REQUESTS.summaryBlocked} {model.counts.blocked}
            </b>{' '}
            — {REQUESTS.summaryMine} {model.counts.mine} · {REQUESTS.summarySystem}{' '}
            {model.counts.system} · {REQUESTS.summaryDoneToday} {model.counts.doneToday}
          </p>
        )}
        {(board.error || rules.error) && (
          <p className="mb-3 text-body text-fg-muted" role="alert">
            {rules.error ? REQUESTS.runsUnavailable : board.error}
          </p>
        )}
        {board.data !== undefined && board.data.contextComplete !== true && (
          <p className="mb-3 text-label text-fg-faint">{REQUESTS.partialNote}</p>
        )}

        {loaded && (
          <>
            <SectionTitle title={REQUESTS.blockedTitle} hint={REQUESTS.blockedHint} />
            {model.blocked.length === 0 ? (
              <Quiet text={REQUESTS.emptyNow} />
            ) : (
              renderRows(model.blocked)
            )}

            <SectionTitle title={REQUESTS.movingTitle} />
            {model.moving.length === 0 ? (
              <Quiet text={REQUESTS.emptyNow} />
            ) : (
              renderRows(model.moving)
            )}

            <SectionTitle title={REQUESTS.doneTitle} hint={REQUESTS.doneHint} />
            {model.done.length === 0 && extraDone.length === 0 ? (
              <Quiet text={REQUESTS.emptyDoneToday} />
            ) : (
              renderRows([...extraDone, ...model.done])
            )}

            <p className="mt-5 text-label text-fg-muted">
              {nonRequestAttention > 0 && (
                <>
                  {REQUESTS.attentionElsewhere(nonRequestAttention)}{' '}
                  <Link
                    to="/beads?view=board"
                    className="underline underline-offset-2 hover:text-fg"
                  >
                    {REQUESTS.kanbanLink}
                  </Link>
                  <br />
                </>
              )}
              {REQUESTS.otherCards(board.data?.hidden?.steps ?? 0)}{' '}
              <Link to="/beads?view=board" className="underline underline-offset-2 hover:text-fg">
                {REQUESTS.kanbanLink}
              </Link>
            </p>
          </>
        )}
      </div>
      {selectedView !== undefined && selectedItem !== undefined && (
        <StepRecord
          view={selectedView}
          item={selectedItem}
          items={selectedPath}
          onClose={() => showOpened(expanded, null)}
          mailTitle={mailTitle}
        />
      )}
    </section>
  );
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mt-6 mb-2 flex items-baseline gap-2.5">
      <h3 className="text-title font-semibold text-fg">{title}</h3>
      {hint !== undefined && <span className="text-label text-fg-faint">{hint}</span>}
    </div>
  );
}

function Quiet({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-dashed border-rule px-4 py-2.5 text-body text-fg-faint">
      {text}
    </div>
  );
}

const MARK_CLASS: Record<RequestMark, string> = {
  me: 'h-3.5 w-3.5 rounded-full border-[3px] border-warn bg-warn/15',
  system: 'h-3.5 w-3.5 rounded-[3px] bg-late',
  moving: 'h-3.5 w-3.5 rounded-full border-[3px] border-done bg-surface',
  done: 'h-3.5 w-3.5 rounded-full bg-done',
  dup: 'h-3.5 w-3.5 rounded-full bg-fg-faint/40',
};

const LANE_CLASS: Record<LaneState, string> = {
  todo: 'bg-surface-tint text-fg-faint',
  done: 'bg-done/20 text-done',
  skip: 'bg-surface-tint/50 text-fg-faint/60 line-through',
  now: 'border border-done text-done font-bold',
  wait: 'bg-warn text-white font-extrabold',
  fail: 'bg-late text-white font-extrabold',
};

function Strip({ strip }: { strip: readonly LaneState[] }) {
  return (
    <div className="flex gap-[3px]" data-testid="lane-strip">
      {strip.map((state, i) => {
        const lane = REQUESTS.lanes[i] ?? '';
        return (
          <div
            key={lane}
            data-lane-state={state}
            aria-label={REQUESTS.stripAria(lane, REQUESTS.laneState[state] ?? '')}
            className={`flex-1 rounded-[3px] py-1 text-center text-[10.5px] leading-tight ${LANE_CLASS[state]}`}
          >
            {lane}
          </div>
        );
      })}
    </div>
  );
}

function RequestRow({
  view,
  open,
  onToggle,
  path,
  pathState,
  selectedKey,
  onSelect,
  mailTitle,
}: {
  view: RequestView;
  open: boolean;
  onToggle: () => void;
  path: readonly PathItem[];
  pathState: 'loading' | 'ok' | 'error';
  selectedKey: string | null;
  onSelect: (key: string) => void;
  mailTitle: (id: string | undefined) => string | undefined;
}) {
  const ids = [view.id, ...view.childIds].join(' › ');
  return (
    <div
      className="mb-2 rounded-lg border border-rule bg-surface"
      data-request-id={view.id}
      data-request-mark={view.mark}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="grid w-full grid-cols-[24px_minmax(0,1fr)_minmax(220px,330px)] items-center gap-3 px-4 py-3 text-left hover:bg-surface-tint/50 focus-mark rounded-lg"
      >
        <span className={MARK_CLASS[view.mark]} aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-[15.5px] font-bold text-fg">
            {view.title}
            <small className="ml-1.5 text-label font-normal text-fg-faint">{ids}</small>
          </span>
          <span className="mt-0.5 block text-[13.5px] text-fg">
            {view.lead.length > 0 && (
              <b
                className={
                  view.mark === 'system'
                    ? 'text-late'
                    : view.mark === 'me'
                      ? 'text-warn'
                      : 'text-done'
                }
              >
                {view.lead}
              </b>
            )}
            {view.lead.length > 0 && view.why.length > 0 ? ' · ' : ''}
            {view.why}
          </span>
        </span>
        <Strip strip={view.strip} />
      </button>
      {open && (
        <div className="border-t border-dashed border-rule px-4 pb-3.5 pt-2.5">
          <div className="mb-2 ml-[60px] text-label text-fg-faint">{REQUESTS.pathTitle}</div>
          {pathState === 'error' && (
            <p className="mb-2 ml-[60px] text-label text-fg-faint">{REQUESTS.pathFailed}</p>
          )}
          {pathState === 'loading' && (
            <p className="mb-2 ml-[60px] text-label text-fg-faint">{REQUESTS.pathLoading}</p>
          )}
          <ol data-testid="request-path">
            {path.map((item) => (
              <PathRow
                key={item.key}
                item={item}
                selected={item.key === selectedKey}
                onSelect={() => onSelect(item.key)}
                mailTitle={mailTitle}
              />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

const DOT_CLASS: Record<DotKind, string> = {
  done: 'left-[3px] h-4 w-4 rounded-full border-[3px] border-surface bg-done',
  skip: 'left-1 h-3.5 w-3.5 rounded-full border-2 border-dashed border-fg-faint/60 bg-surface',
  fail: 'left-[3px] h-4 w-4 rounded-[3px] border-[3px] border-surface bg-late',
  wait: 'left-[3px] h-4 w-4 rounded-full border-[3px] border-warn bg-warn/15',
  now: 'left-[3px] h-4 w-4 rounded-full border-[3px] border-done bg-surface',
  todo: 'left-1 h-3.5 w-3.5 rounded-full border-2 border-fg-faint/60 bg-surface',
};

export function Dot({ kind, inline = false }: { kind: DotKind; inline?: boolean }) {
  if (inline) {
    return (
      <span
        aria-hidden="true"
        className={`relative inline-block align-[-2px] ${DOT_CLASS[kind].replace(/left-\S+/, '')}`}
      />
    );
  }
  return <span aria-hidden="true" className={`absolute top-2.5 ${DOT_CLASS[kind]}`} />;
}

function PathText({
  item,
  mailTitle,
}: {
  item: PathItem;
  mailTitle: (id: string | undefined) => string | undefined;
}) {
  if (item.text === undefined && item.textLead === undefined) return null;
  if (item.textTone === 'wait') {
    const subject = mailTitle(item.mailId);
    return (
      <div className="mt-0.5 text-[13px] leading-snug text-fg">
        <b className="text-warn">{item.textLead}</b>
        {' — '}
        {item.mailId === undefined ? (
          item.text
        ) : (
          <Link
            to={`/mail?${new URLSearchParams({ message: item.mailId }).toString()}`}
            onClick={(e) => e.stopPropagation()}
            className="underline underline-offset-2 hover:text-done"
          >
            {item.text}
            {subject === undefined ? '' : ` 「${subject}」`}
          </Link>
        )}
      </div>
    );
  }
  const text = item.text ?? '';
  if (item.textTone === 'fail') {
    const cut = text.indexOf(' — ');
    const head = cut < 0 ? text : text.slice(0, cut);
    const tail = cut < 0 ? '' : text.slice(cut);
    return (
      <div className="mt-0.5 text-[13px] leading-snug text-fg">
        <b className="text-late">{head}</b>
        {tail}
      </div>
    );
  }
  return <div className="mt-0.5 text-[13px] leading-snug text-fg">{text}</div>;
}

function PathRow({
  item,
  selected,
  onSelect,
  mailTitle,
}: {
  item: PathItem;
  selected: boolean;
  onSelect: () => void;
  mailTitle: (id: string | undefined) => string | undefined;
}) {
  const quiet = item.dot === 'skip' || item.dot === 'todo';
  return (
    <li
      className="group grid cursor-pointer grid-cols-[52px_22px_minmax(0,1fr)] gap-x-2"
      data-path-kind={item.kind}
      data-path-dot={item.dot}
      onClick={onSelect}
    >
      <div className="pt-2 text-right text-label text-fg-faint tabular-nums">
        {kstClock(item.at)}
      </div>
      <div className="relative">
        <span className="absolute bottom-0 left-[10px] top-0 w-0.5 bg-rule" aria-hidden="true" />
        <Dot kind={item.dot} />
      </div>
      <button
        type="button"
        aria-pressed={selected}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        className={`my-0.5 rounded-md px-2.5 pb-2 pt-1.5 text-left focus-mark ${
          selected ? 'bg-done/10 outline outline-2 outline-done' : 'group-hover:bg-surface-tint/60'
        }`}
      >
        <div className={`text-[14px] ${quiet ? 'font-medium text-fg-faint' : 'font-bold text-fg'}`}>
          {item.name}
          {item.sub !== undefined && item.sub.length > 0 && (
            <span className="ml-1.5 text-label font-normal text-fg-muted">{item.sub}</span>
          )}
        </div>
        <PathText item={item} mailTitle={mailTitle} />
      </button>
    </li>
  );
}

// ── the step record (right side) ────────────────────────────────────────────

function Box({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="my-2.5 rounded-lg border border-rule bg-surface px-3 py-2.5 text-[13px] leading-relaxed">
      <h4 className="mb-1 text-label font-semibold text-fg-faint">{title}</h4>
      {children}
    </div>
  );
}

function isUrl(value: string): boolean {
  return /^https?:\/\/\S+$/.test(value);
}

function EvidenceValue({ value }: { value: string }) {
  if (isUrl(value)) {
    return (
      <a
        href={value}
        target="_blank"
        rel="noreferrer"
        className="break-all text-done underline underline-offset-2"
      >
        {prShort(value) ?? value}
      </a>
    );
  }
  return <span className="break-words">{value}</span>;
}

function StepRecord({
  view,
  item,
  items,
  onClose,
  mailTitle,
}: {
  view: RequestView;
  item: PathItem;
  items: readonly PathItem[];
  onClose: () => void;
  mailTitle: (id: string | undefined) => string | undefined;
}) {
  const primary = primaryMember(item);
  const next = nextAfter(items, item);
  const request = view.bead;
  const others =
    primary === undefined
      ? []
      : item.members.filter((m) => m !== primary && m.entry.attempt === primary.entry.attempt);
  const heading =
    item.kind === 'round' && primary !== undefined
      ? `${phaseWord(primary)} · ${REQUESTS.attempts([primary.entry.attempt ?? 0])}`
      : item.name;
  const subParts =
    item.kind === 'request'
      ? [item.sub, kstClock(item.at)]
      : primary === undefined
        ? [kstClock(item.at)]
        : [
            roleName(primary),
            primary.entry.status === 'closed'
              ? REQUESTS.sideEnded(kstClock(primary.entry.updated_at))
              : REQUESTS.sideStarted(
                  kstClock(memberMeta(primary, 'pc.claimed_at') ?? primary.entry.updated_at),
                ),
            REQUESTS.sideCard(primary.entry.bead),
          ];
  const evidence = evidenceOf(
    item.kind === 'request' ? request?.metadata : primary?.bead?.metadata,
  );
  const pr = primary === undefined ? undefined : memberMeta(primary, 'evidence.pr');
  const commit =
    primary === undefined
      ? undefined
      : (memberMeta(primary, 'evidence.rev') ?? memberMeta(primary, 'evidence.commit'));
  const note = primary === undefined ? undefined : memberMeta(primary, 'inbox.note');
  const asked = primary === undefined ? undefined : memberMeta(primary, 'inbox.asked');
  const answer = primary === undefined ? undefined : memberMeta(primary, 'inbox.human_answer');

  return (
    <aside
      className="sticky top-0 w-[540px] shrink-0 self-start border-l-2 border-done bg-surface-tint/40 px-5 py-5"
      aria-label={heading}
      data-testid="step-record"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="text-label text-fg-faint">
          {view.id} › {item.name}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-label text-fg-muted hover:text-fg focus-mark"
        >
          {REQUESTS.sideClose}
        </button>
      </div>
      <h3 className="mt-1 text-[20px] font-bold text-fg">{heading}</h3>
      <div className="text-[12.5px] text-fg-muted">
        {subParts.filter((p) => p !== undefined && p.length > 0).join(' · ')}
      </div>

      {item.kind === 'request' ? (
        <>
          <Box title={REQUESTS.sideRequestBody}>
            <p className="whitespace-pre-wrap break-words">
              {request?.description ?? request?.title ?? ''}
            </p>
          </Box>
          {(request?.metadata?.['intake.reason'] ?? request?.metadata?.['intake.note']) !==
            undefined && (
            <Box title={REQUESTS.sideIntakeReason}>
              <p className="break-words">
                {[
                  request?.metadata?.['intake.path'],
                  request?.metadata?.['intake.reason'],
                  request?.metadata?.['intake.note'],
                ]
                  .filter((v): v is string => v !== undefined && v.trim() !== '')
                  .join(' · ')}
              </p>
            </Box>
          )}
        </>
      ) : (
        primary !== undefined && (
          <>
            <dl className="my-3.5 grid grid-cols-[90px_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 text-[13px]">
              <dt className="text-fg-faint">{REQUESTS.sideResult}</dt>
              <dd>
                <span
                  className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-extrabold ${
                    isFailingVerdict(primary) ? 'bg-late/10 text-late' : 'bg-done/10 text-done'
                  }`}
                >
                  <Dot
                    kind={
                      primary.entry.status !== 'closed'
                        ? item.dot
                        : isFailingVerdict(primary)
                          ? 'fail'
                          : primary.entry.outcome === 'skipped'
                            ? 'skip'
                            : 'done'
                    }
                    inline
                  />
                  {primary.entry.status !== 'closed'
                    ? (item.textLead ?? REQUESTS.laneState.now)
                    : verdictPlain(primary.entry.verdict) ||
                      REQUESTS.laneState[primary.entry.outcome === 'skipped' ? 'skip' : 'done']}
                </span>
                {isFailingVerdict(primary) && (
                  <span className="ml-1.5 text-fg-muted">→ {REQUESTS.sideGoesBack}</span>
                )}
              </dd>
              {(pr !== undefined || commit !== undefined) && (
                <>
                  <dt className="text-fg-faint">{REQUESTS.sideSeen}</dt>
                  <dd>
                    {pr !== undefined && <EvidenceValue value={pr} />}
                    {pr !== undefined && commit !== undefined && ' · '}
                    {commit !== undefined && REQUESTS.commitShort(commit)}
                  </dd>
                </>
              )}
              {others.length > 0 && (
                <>
                  <dt className="text-fg-faint">{REQUESTS.sideSameRound}</dt>
                  <dd>
                    {others
                      .map(
                        (m) =>
                          `${phaseWord(m)} — ${verdictPlain(m.entry.verdict) || '—'}(${m.entry.bead})`,
                      )
                      .join(' · ')}
                  </dd>
                </>
              )}
            </dl>
            <Box title={REQUESTS.sideNote}>
              {note === undefined && asked === undefined ? (
                <span className="text-fg-faint">{REQUESTS.sideNoNote}</span>
              ) : (
                <>
                  {note !== undefined && <p className="whitespace-pre-wrap break-words">{note}</p>}
                  {asked !== undefined && (
                    <p className="mt-1 break-words text-fg-muted">
                      {REQUESTS.sideAsked}: {ATTENTION.waitVerdict[asked] ?? asked}
                      {answer !== undefined && ` · ${REQUESTS.humanAnswered}: ${answer}`}
                    </p>
                  )}
                </>
              )}
            </Box>
          </>
        )
      )}

      {item.kind !== 'request' && primary === undefined && item.members.length > 0 && (
        <Box title={item.name}>
          <p>{[...new Set(item.members.map((m) => m.def?.title ?? m.entry.step))].join(' · ')}</p>
        </Box>
      )}

      {(item.kind === 'request' || primary !== undefined) && (
        <Box title={REQUESTS.sideEvidence}>
          {evidence.length === 0 ? (
            <span className="text-fg-faint">{REQUESTS.sideNoEvidence}</span>
          ) : (
            <ul className="flex flex-col gap-1">
              {evidence.map((e) => (
                <li key={e.key} className="text-[12.5px]">
                  <span className="text-fg-faint">{e.label}</span> <EvidenceValue value={e.value} />
                </li>
              ))}
            </ul>
          )}
        </Box>
      )}

      <Box title={REQUESTS.sideNext}>
        {next === undefined ? (
          <span className="text-fg-faint">{REQUESTS.sideNoNext}</span>
        ) : (
          <span>
            {kstClock(next.at)} {next.name}
            {next.sub !== undefined && next.sub.length > 0 ? ` (${next.sub})` : ''}
            {next.textTone === 'wait'
              ? ` — ${next.textLead ?? ''}${mailTitle(next.mailId) === undefined ? '' : ` 「${mailTitle(next.mailId)}」`}`
              : next.text !== undefined && next.text.length > 0
                ? ` — ${next.text}`
                : ''}
          </span>
        )}
      </Box>

      <EngineRecord item={item} view={view} />
    </aside>
  );
}

function EngineRecord({ item, view }: { item: PathItem; view: RequestView }) {
  const rows: Array<[string, string]> = [];
  const cardId = item.kind === 'request' ? view.id : undefined;
  for (const m of item.members) {
    rows.push([REQUESTS.engineStepCard, `${m.entry.bead} · ${m.def?.title ?? m.entry.step}`]);
    const ref = memberMeta(m, 'pc.step_ref');
    if (ref !== undefined) rows.push([REQUESTS.engineStepRef, ref]);
    if (m.entry.attempt !== undefined) rows.push([REQUESTS.engineAttempt, String(m.entry.attempt)]);
    if (m.bead?.assignee !== undefined && m.bead.assignee !== '')
      rows.push([REQUESTS.engineSession, m.bead.assignee]);
    if (m.entry.outcome !== undefined) rows.push([REQUESTS.engineOutcome, m.entry.outcome]);
    const claimed = memberMeta(m, 'pc.claimed_at');
    if (claimed !== undefined) rows.push([REQUESTS.engineClaimed, kstClock(claimed)]);
  }
  const run = item.run ?? item.members[0]?.run;
  if (run !== undefined) rows.push([REQUESTS.engineRun, run.card.root]);
  const openId = cardId ?? item.members[0]?.entry.bead;
  return (
    <details className="mt-3.5 text-label text-fg-faint">
      <summary className="cursor-pointer select-none hover:text-fg-muted">
        {REQUESTS.engineTitle}
      </summary>
      <dl className="mt-2 grid grid-cols-[90px_minmax(0,1fr)] gap-x-2.5 gap-y-1">
        {rows.map(([k, v], i) => (
          <PathMemberRow key={`${k}-${i}`} label={k} value={v} />
        ))}
      </dl>
      {openId !== undefined && (
        <Link
          to={`/beads?${new URLSearchParams({ view: 'board', bead: openId }).toString()}`}
          className="mt-2 inline-block underline underline-offset-2 hover:text-fg"
        >
          {REQUESTS.engineOpenCard}
        </Link>
      )}
    </details>
  );
}

function PathMemberRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="break-all text-fg-muted">{value}</dd>
    </>
  );
}

export type { PathMember };
