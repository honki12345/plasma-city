import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PC_EVENT_PREFIX } from 'gas-city-dashboard-shared';
import { formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { useAttentionModel } from '../attention/context';
import { inProgressCardNote } from '../attention/beadsNeedingAttention';
import type { AttentionItem } from '../attention/compose';
import { elapsedSince, formatElapsedFine } from '../attention/elapsed';
import {
  attentionBeadIds,
  beadIdFromHref,
  compareRequestAttention,
  onLooseBeadOnly,
  requestAttentionKind,
} from '../attention/requestAttention';
import { resourceAttentionSeverity } from '../attention/routeHighlight';
import { BeadGroupList, type RowMine } from '../components/beads/BeadGroupList';
import { BeadDetailModal } from '../components/BeadDetailModal';
import { Button } from '../components/Button';
import { FilterChips } from '../components/FilterChips';
import { ListSearchBar } from '../components/ListSearchBar';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useNow } from '../contexts/NowContext';
import { READ_ONLY_CONTROL_TITLE, ReadOnlyBadge, useReadOnly } from '../contexts/ReadOnlyContext';
import { buildBeadGraph } from '../lib/beadGraph';
import { groupBeads, groupKeyIndex, type BeadGroup } from '../lib/beadGroups';
import { BEADS } from '../lib/ko/beads';
import { resolveRigName, rigNameOptions } from '../lib/rigNames';
import { useCachedData } from '../hooks/useCachedData';
import { useGcEventRefresh } from '../hooks/useGcEvents';
import { useListFilters, type FilterChip } from '../hooks/useListFilters';
import { beadProject } from '../hooks/projectOf';
import { listSupervisorAgents, type SupervisorAgent } from '../supervisor/agentReads';
import {
  listSupervisorBeads,
  listSupervisorClosedRequests,
  listSupervisorConvoys,
  type SupervisorBead,
} from '../supervisor/beadReads';
import { listSupervisorRigs } from '../supervisor/rigReads';
import { closeSupervisorBead, createAndSlingSupervisorBead } from '../supervisor/beadWrites';
import { listSupervisorSessions } from '../supervisor/sessionReads';

const RIG_FILTER_ALL = '';
// ca-y1mxzx: the board filters requests, not beads — a request is either in
// flight or over (GitHub's Open / Closed). What differs inside 진행 중 (waiting
// on the operator, on CI, or the city working) is a row tag and the order
// (내 차례 first), not another chip.
type RequestStatus = 'active' | 'done';
const REQUEST_ACTIVE: RequestStatus = 'active';
const REQUEST_DONE: RequestStatus = 'done';
// The board's refresh is a full list refetch (~1.3MB on a busy city). A busy
// city emits bead.* events roughly every few seconds, so the default ~2.5s
// coalesce window still drives a near-continuous full refetch — wasteful under
// normal churn and, when the supervisor's task query spikes to 14-21s, enough
// to keep superseding each in-flight slow fetch before it lands. Coalesce the
// board's SSE-driven refresh into a much wider trailing window so churn yields
// at most one refetch per window and a latency spike can no longer empty it.
const BOARD_REFRESH_COALESCE_MS = 10_000;

interface ActionMessage {
  tone: 'ok' | 'error';
  text: string;
}

// Search only: the status chips act on whole requests (see RequestStatus).
const NO_BEAD_CHIPS: ReadonlyArray<FilterChip<SupervisorBead>> = [];

const BEAD_SEARCH_FIELDS = (b: SupervisorBead): ReadonlyArray<string | undefined> => [
  b.id,
  b.title,
  b.assignee,
  ...(b.labels ?? []),
];

export function BeadsPage() {
  const attention = useAttentionModel();
  const readOnly = useReadOnly();
  const cityName = getActiveCity();
  const cityCacheKey = cityName ?? 'no-city';
  const [searchParams] = useSearchParams();
  const selectedBeadParam = normalizeSelectedBeadParam(searchParams.get('bead'));
  const [rigFilter, setRigFilter] = useState<string>(RIG_FILTER_ALL);
  // Closed beads dwarf the open queue (~199.7K closed vs ~1K open on this
  // city), so scanning them on every load makes the `task` query spike and
  // trips the fetch-window truncation warning. Default the board to the
  // non-closed set (open/in_progress/blocked) and fetch closed beads lazily,
  // only once the operator activates the `closed` status control. showClosed
  // drives BOTH the fetch (includeClosed) and the cache key so flipping it
  // forces exactly one fresh fan-out. It lives here — outside useListFilters,
  // which is declared below and owns the client-side chip filters — because
  // the fetch must be parameterized before the filters hook exists (the
  // hook needs `rows` from this fetch). The `closed` chip's toggle is wired
  // to flip showClosed in addition to the normal client filter, keeping the
  // four status controls reading as one group while `closed` alone widens
  // the data scope.
  // ca-y1mxzx: the controls are now 「진행 중 · 끝남」 over requests; 끝남 (or
  // neither, which shows both) is what widens the fetch to closed beads.
  const [requestStatus, setRequestStatus] = useState<ReadonlySet<RequestStatus>>(
    () => new Set([REQUEST_ACTIVE]),
  );
  const showActive = requestStatus.size === 0 || requestStatus.has(REQUEST_ACTIVE);
  const showDone = requestStatus.size === 0 || requestStatus.has(REQUEST_DONE);
  const showClosed = showDone;
  const [selectedId, setSelectedId] = useState<string | null>(selectedBeadParam);
  // A bead picked from an expanded group graph may be outside the board list
  // (a closed step); keep the clicked row so the modal opens without a refetch.
  const [selectedHint, setSelectedHint] = useState<SupervisorBead | null>(null);
  const [closing, setClosing] = useState<SupervisorBead | null>(null);
  const [actionInFlight, setActionInFlight] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<ActionMessage | null>(null);
  const [creating, setCreating] = useState(false);
  const [createInFlight, setCreateInFlight] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newRig, setNewRig] = useState('');
  const [newAgent, setNewAgent] = useState('');

  const { data, loading, error, refresh } = useCachedData(
    `beads:board:${cityCacheKey}:${rigFilter}:${showClosed ? 'all' : 'open'}`,
    () =>
      listSupervisorBeads({
        includeClosed: showClosed,
        ...(rigFilter === RIG_FILTER_ALL ? {} : { rigFilter }),
      }),
  );
  const rows = useMemo(() => data?.items ?? [], [data]);
  const totalShown = data?.total ?? 0;
  const upstreamTotal = data?.upstream_total;
  const upstreamFetched = data?.upstream_fetched;
  const fetchLimit = data?.fetch_limit;
  const hasLoadedBoard = data !== undefined;

  const sessions = useCachedData(`sessions:${cityCacheKey}`, listSupervisorSessions);
  const sessionItems = useMemo(() => sessions.data?.items ?? [], [sessions.data]);
  const agents = useCachedData(`agents:${cityCacheKey}`, listSupervisorAgents);
  const agentItems = useMemo(() => agents.data?.items ?? [], [agents.data]);
  const rigs = useCachedData(`rigs:${cityCacheKey}`, listSupervisorRigs);
  // A continued request (`.2`) reaches its run only through the run's input
  // convoy; without them it still lists, as two rows.
  const convoys = useCachedData(`beads:convoys:${cityCacheKey}`, (signal) =>
    listSupervisorConvoys({ signal }).catch(() => []),
  );
  const convoyItems = useMemo(() => convoys.data ?? [], [convoys.data]);
  // 끝남: finished request cards read whole (the closed window is mostly steps).
  const closedRequests = useCachedData(
    `beads:closed-requests:${cityCacheKey}:${rigFilter}:${showClosed ? 'on' : 'off'}`,
    (signal) =>
      showClosed
        ? listSupervisorClosedRequests({
            signal,
            ...(rigFilter === RIG_FILTER_ALL ? {} : { rigFilter }),
          }).catch(() => [])
        : Promise.resolve([]),
  );
  const rigItems = useMemo(() => rigs.data?.items ?? [], [rigs.data]);

  // The dropdown lists the supervisor's authoritative rig names, never the raw
  // `agent.rig` values — those are sometimes filesystem paths and sometimes
  // directories that belong to no registered rig at all. Agents are matched to
  // a rig by canonicalizing their reported `rig` against the same list, so an
  // agent reporting a path still groups under its real rig name.
  const dispatchRigOptions = useMemo(() => rigNameOptions(rigItems), [rigItems]);
  const agentRigName = useCallback(
    (agent: SupervisorAgent) => resolveRigName(agent.rig, rigItems),
    [rigItems],
  );
  const filteredDispatchAgents = useMemo(
    () =>
      newRig.length === 0
        ? agentItems
        : agentItems.filter((agent) => agentRigName(agent) === newRig),
    [agentItems, agentRigName, newRig],
  );

  useEffect(() => {
    if (!creating) return;
    if (filteredDispatchAgents.length === 0) {
      if (newAgent.length > 0) setNewAgent('');
      return;
    }
    if (!filteredDispatchAgents.some((agent) => agent.name === newAgent)) {
      setNewAgent(filteredDispatchAgents[0]?.name ?? '');
    }
  }, [creating, filteredDispatchAgents, newAgent]);

  useEffect(() => {
    if (rigFilter !== RIG_FILTER_ALL && !dispatchRigOptions.includes(rigFilter)) {
      setRigFilter(RIG_FILTER_ALL);
    }
  }, [dispatchRigOptions, rigFilter]);

  const filteredRows = useMemo(() => {
    const extra = closedRequests.data ?? [];
    if (extra.length === 0) return rows;
    const seen = new Set(rows.map((bead) => bead.id));
    return [...rows, ...extra.filter((bead) => !seen.has(bead.id))];
  }, [rows, closedRequests.data]);

  const filters = useListFilters<SupervisorBead>({
    viewKey: 'beads',
    rows: filteredRows,
    projectOf: beadProject,
    searchOf: BEAD_SEARCH_FIELDS,
    chips: NO_BEAD_CHIPS,
  });

  const toggleRequestStatus = useCallback((id: string) => {
    if (id !== REQUEST_ACTIVE && id !== REQUEST_DONE) return;
    setRequestStatus((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Re-read the session roster alongside the board. A pool worker that spawns
  // after the page opened claims its card with a bead event; with the roster
  // read only once at mount, that card's assignee resolves to no session and
  // reads "stalled · no live session" although the worker is active.
  const { refresh: refreshSessions } = sessions;
  const { refresh: refreshConvoys } = convoys;
  const { refresh: refreshClosedRequests } = closedRequests;
  useGcEventRefresh(
    [PC_EVENT_PREFIX.bead],
    () => {
      void refresh();
      void refreshSessions();
      void refreshConvoys();
      void refreshClosedRequests();
    },
    {
      coalesceMs: BOARD_REFRESH_COALESCE_MS,
    },
  );

  useEffect(() => {
    if (selectedBeadParam !== null) setSelectedId(selectedBeadParam);
  }, [selectedBeadParam]);

  const runClose = useCallback(
    async (bead: SupervisorBead) => {
      // Defense-in-depth: the disabled buttons already block this, but a
      // keyboard/programmatic path must never reach a write the server 405s.
      if (readOnly) return;
      setActionInFlight(bead.id);
      setActionMessage(null);
      try {
        await closeSupervisorBead(bead.id);
        setClosing(null);
        setActionMessage({ tone: 'ok', text: BEADS.closedMessage(bead.id) });
        await refresh();
      } catch (err) {
        setActionMessage({ tone: 'error', text: formatApiError(err, BEADS.closeFailed) });
      } finally {
        setActionInFlight(null);
      }
    },
    [readOnly, refresh],
  );

  const openCreateBead = useCallback(() => {
    // Plasma City: a new card goes to the mayor by default (under its own rig,
    // or city-wide when it has none); without a mayor, the upstream default
    // (first rig's first agent).
    const mayor = agentItems.find(isMayorAgent);
    const defaultRig =
      mayor !== undefined ? (agentRigName(mayor) ?? '') : (dispatchRigOptions[0] ?? '');
    const defaultAgent =
      mayor ??
      agentItems.find((agent) => defaultRig.length === 0 || agentRigName(agent) === defaultRig);
    setNewTitle('');
    setNewBody('');
    setNewRig(defaultRig);
    setNewAgent(defaultAgent?.name ?? '');
    setCreateError(null);
    setActionMessage(null);
    setCreating(true);
  }, [agentItems, agentRigName, dispatchRigOptions]);

  const handleDispatchRigChange = useCallback(
    (rig: string) => {
      setNewRig(rig);
      const currentAgentStillVisible = agentItems.some(
        (agent) => agent.name === newAgent && (rig.length === 0 || agentRigName(agent) === rig),
      );
      if (!currentAgentStillVisible) {
        const defaultAgent = agentItems.find(
          (agent) => rig.length === 0 || agentRigName(agent) === rig,
        );
        setNewAgent(defaultAgent?.name ?? '');
      }
    },
    [agentItems, agentRigName, newAgent],
  );

  const createAndSling = useCallback(async () => {
    // Defense-in-depth: a form Enter-submit can fire even with the submit
    // button disabled, so guard the write itself in read-only mode.
    if (readOnly) return;
    setCreateInFlight(true);
    setCreateError(null);
    try {
      const result = await createAndSlingSupervisorBead({
        title: newTitle,
        description: newBody,
        rig: newRig,
        target: newAgent,
      });
      setActionMessage({
        tone: 'ok',
        text: BEADS.createdMessage(result.bead.id, newAgent),
      });
      setCreating(false);
      await refresh();
    } catch (err) {
      setCreateError(formatApiError(err, BEADS.createFailed));
    } finally {
      setCreateInFlight(false);
    }
  }, [newAgent, newBody, newRig, newTitle, readOnly, refresh]);

  const matched = useMemo(() => filters.groups.flatMap((group) => group.rows), [filters.groups]);
  const graph = useMemo(() => buildBeadGraph(matched), [matched]);
  // Dependency groups (ca-l7x0z) are built over every listed bead so a
  // group stays whole under search/status chips; the chips then pick which
  // groups (and loose beads) are listed — a group shows when any of its
  // beads, or its request card, matches.
  const grouping = useMemo(
    () => groupBeads(filteredRows, convoyItems),
    [filteredRows, convoyItems],
  );
  const nowMs = useNow();

  // 내 차례 per request (ca-y1mxzx). The badge-counting attention items are
  // placed on the row of the request they belong to — by the card's own id,
  // or the run root / folded cards the item names — and the best one says why
  // the row waits. An item on a bead with no request stays inside the folded
  // 「따로 있는 비즈」 line (marked on that bead, not counted) — the same card
  // is never shown twice. Only items whose card is not listed at all (a card
  // outside the list, a read error) get their own line at the top.
  const mine = useMemo(() => {
    const rowsById = new Map(filteredRows.map((bead) => [bead.id, bead]));
    const keyOfBead = groupKeyIndex(grouping.groups);
    const keyOf = (id: string) => keyOfBead(rowsById.get(id) ?? { id });
    const looseIds = new Set(grouping.loose.map((bead) => bead.id));
    const best = new Map<string, AttentionItem>();
    const orphanItems: AttentionItem[] = [];
    // Loose beads that wait on the operator: marked inside the folded line.
    const looseMine = new Set<string>();
    for (const item of attention.byDomain.beads.items) {
      if (item.severity !== 'attention' && item.severity !== 'watch') continue;
      if (onLooseBeadOnly(item, looseIds, keyOf)) {
        const id = attentionBeadIds(item).find((beadId) => looseIds.has(beadId));
        if (id !== undefined) looseMine.add(id);
        continue;
      }
      const key =
        requestAttentionKind(item) === null
          ? null
          : (attentionBeadIds(item)
              .map(keyOf)
              .find((k): k is string => k !== null) ?? null);
      if (key === null) {
        orphanItems.push(item);
        continue;
      }
      const current = best.get(key);
      if (current === undefined || compareRequestAttention(item, current) < 0) best.set(key, item);
    }
    const toMine = (item: AttentionItem): RowMine => {
      const decision = requestAttentionKind(item) === 'decision';
      const ageMs = elapsedSince(item.updatedAt, nowMs);
      // Some summaries lead with the card's title (「<title> · 46시간 전에 열림」);
      // on a row already titled by the request, name the card and reason instead.
      const beadId = beadIdFromHref(item.href);
      const beadTitle = beadId === null ? undefined : rowsById.get(beadId)?.title;
      const summary = item.summary ?? '';
      const titled =
        beadTitle !== undefined && summary.startsWith(`${beadTitle} · `)
          ? `${item.title} · ${summary.slice(beadTitle.length + 3)}`
          : summary.length > 0
            ? summary
            : item.title;
      // A decision reads 「결정 기다림 2일째 · 기획: <what to decide>」 — the step
      // name without its (…) detail, then the question without the leading
      // request id the row already shows.
      const step = item.title.replace(/\s*\([^)]*\)\s*$/, '');
      const firstWord = summary.split(' ', 1)[0] ?? '';
      const question =
        firstWord.length > 0 && rowsById.has(firstWord)
          ? summary.slice(firstWord.length + 1)
          : summary;
      const what = question.length > 0 ? `${step}: ${question}` : step;
      const line = decision
        ? ageMs === null
          ? BEADS.decisionWaiting(what)
          : BEADS.decisionWaitingFor(formatElapsedFine(ageMs), what)
        : titled;
      return {
        line,
        beadId: beadIdFromHref(item.href),
        decision,
        severity: item.severity === 'attention' ? 'attention' : 'watch',
      };
    };
    const byKey = new Map<string, { item: AttentionItem; mine: RowMine }>();
    for (const [key, item] of best) byKey.set(key, { item, mine: toMine(item) });
    const orphans = orphanItems.map((item) => {
      const beadId = beadIdFromHref(item.href);
      return {
        id: item.id,
        title:
          beadId === null || item.title.startsWith(beadId) ? item.title : `${beadId} ${item.title}`,
        mine: toMine(item),
      };
    });
    return { byKey, orphans, looseMine };
  }, [attention.byDomain.beads.items, filteredRows, grouping.groups, grouping.loose, nowMs]);

  const visibleGroups = useMemo(() => {
    const matchedIds = new Set(matched.map((bead) => bead.id));
    const searched = grouping.groups.filter(
      (group) =>
        group.requests.some((request) => matchedIds.has(request.id)) ||
        group.beads.some((bead) => matchedIds.has(bead.id)),
    );
    const active = searched.filter((group) => !group.done);
    const done = searched.filter((group) => group.done);
    // 내 차례 requests first — a decision before a wait, the longest wait first.
    const mineFirst = (groups: readonly BeadGroup[]) => {
      const waiting = groups
        .filter((group) => mine.byKey.has(group.key))
        .sort((a, b) => {
          const ia = mine.byKey.get(a.key)?.item;
          const ib = mine.byKey.get(b.key)?.item;
          return ia === undefined || ib === undefined ? 0 : compareRequestAttention(ia, ib);
        });
      return [...waiting, ...groups.filter((group) => !mine.byKey.has(group.key))];
    };
    // Beads on no request: one folded line at the bottom of 진행 중, not counted
    // as requests. Those waiting on the operator mark that line (내 차례 N).
    const loose = showActive
      ? grouping.loose.filter((bead) => bead.status !== 'closed' && matchedIds.has(bead.id))
      : [];
    return {
      groups: [...(showActive ? mineFirst(active) : []), ...(showDone ? done : [])],
      activeCount: active.length,
      doneCount: done.length,
      mineCount: active.filter((group) => mine.byKey.has(group.key)).length,
      loose,
      looseMineCount: loose.filter((bead) => mine.looseMine.has(bead.id)).length,
    };
  }, [grouping, matched, mine, showActive, showDone]);
  const searchText = filters.search.trim().toLowerCase();
  const visibleOrphans = useMemo(
    () =>
      showActive
        ? mine.orphans.filter(
            (orphan) =>
              searchText.length === 0 ||
              `${orphan.title} ${orphan.mine.line}`.toLowerCase().includes(searchText),
          )
        : [],
    [mine.orphans, searchText, showActive],
  );
  const mineOf = useCallback((groupKey: string) => mine.byKey.get(groupKey)?.mine ?? null, [mine]);
  const requestChips = useMemo(
    () => [
      {
        id: REQUEST_ACTIVE,
        label: BEADS.requestChip(
          BEADS.requestActive,
          hasLoadedBoard ? visibleGroups.activeCount : null,
        ),
      },
      {
        id: REQUEST_DONE,
        label: BEADS.requestChip(
          BEADS.requestDone,
          hasLoadedBoard && showClosed ? visibleGroups.doneCount : null,
        ),
      },
    ],
    [hasLoadedBoard, showClosed, visibleGroups.activeCount, visibleGroups.doneCount],
  );
  const selectedBead = useMemo(
    () =>
      rows.find((bead) => bead.id === selectedId) ??
      (selectedHint?.id === selectedId ? selectedHint : null),
    [rows, selectedHint, selectedId],
  );
  const selectBead = useCallback((bead: SupervisorBead) => {
    setSelectedHint(bead);
    setSelectedId(bead.id);
  }, []);
  const selectedNode = useMemo(
    () => (selectedId === null ? null : (graph.nodes.get(selectedId) ?? null)),
    [graph, selectedId],
  );
  const beadAttentionSeverity = useMemo(
    () => (beadId: string) => resourceAttentionSeverity(attention, 'beads', beadId),
    [attention],
  );

  // In-progress liveness notes (gp-6xd): who holds the bead and whether they
  // are alive, or the waiting/stalled reason. Computed from the sessions the
  // page already fetches for the detail modal, via the same selector module
  // the nav badge reads — one rule set, three surfaces. While the session
  // read is pending, failed, or partial, `sessionsForNotes` stays undefined
  // so the selector skips session-dependent stall checks instead of calling
  // every assigned card "no live session" against an empty roster. The
  // app-level 1s clock keeps ages advancing and lets a quiet card cross the
  // stalled threshold without a data refresh.
  const sessionsForNotes = useMemo(
    () =>
      sessions.data === undefined || sessions.data.partial === true
        ? undefined
        : (sessions.data.items ?? []),
    [sessions.data],
  );
  const beadNoteOf = useMemo(() => {
    const notes = new Map<string, string>();
    for (const bead of filteredRows) {
      if (bead.status !== 'in_progress') continue;
      const note = inProgressCardNote(bead, sessionsForNotes, nowMs);
      if (note !== null) notes.set(bead.id, note);
    }
    return (beadId: string) => notes.get(beadId) ?? null;
  }, [filteredRows, sessionsForNotes, nowMs]);

  // The "Needs you" section (plasmacity-dashboard-2j8e.3) renders the same
  // beads-domain attention items the nav badge counts, so the page count and the
  // badge agree. Each item opens the bead to act on it — the operator does not
  // claim beads (a bead assignee must be a concrete session, never the human
  // operator), so there is no inline Claim affordance.
  const renderBeadActions = useCallback(
    (bead: SupervisorBead) => {
      const busy = actionInFlight !== null;
      const actionLabel = actionInFlight === bead.id ? BEADS.closing : null;

      const roTitle = readOnly ? READ_ONLY_CONTROL_TITLE : undefined;

      return (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {readOnly && <ReadOnlyBadge />}
          {actionLabel && (
            <span className="text-label uppercase tracking-wider text-fg-faint">{actionLabel}</span>
          )}
          <Button
            type="button"
            size="sm"
            tone="quiet"
            title={roTitle}
            disabled={readOnly || busy || bead.status === 'closed'}
            onClick={() => {
              setActionMessage(null);
              setClosing(bead);
            }}
          >
            {BEADS.close}
          </Button>
        </div>
      );
    },
    [actionInFlight, readOnly],
  );

  const synopsis = useMemo(
    () =>
      hasLoadedBoard
        ? buildSynopsis(
            filteredRows,
            totalShown,
            rigFilter,
            showActive
              ? BEADS.synopsisRequests(
                  visibleGroups.activeCount,
                  // 내 차례 on the page, counted like the menu badge: request rows,
                  // unlisted-card lines and loose beads marked in the folded line.
                  visibleGroups.mineCount + visibleOrphans.length + visibleGroups.looseMineCount,
                )
              : BEADS.synopsisDone(visibleGroups.doneCount),
          )
        : BEADS.loadingBeads,
    [filteredRows, hasLoadedBoard, totalShown, rigFilter, showActive, visibleGroups, visibleOrphans.length],
  );

  const isTruncated =
    typeof upstreamTotal === 'number' &&
    typeof upstreamFetched === 'number' &&
    upstreamFetched < upstreamTotal;

  return (
    <section>
      <PageHeader
        title={BEADS.title}
        synopsis={synopsis}
        meta={
          <>
            {error && (
              <span className="normal-case text-body text-accent" role="alert">
                {error}
              </span>
            )}
            {sessions.error && (
              <span className="normal-case text-body text-accent" role="alert">
                {sessions.error}
              </span>
            )}
            {agents.error && (
              <span className="normal-case text-body text-accent" role="alert">
                {agents.error}
              </span>
            )}
            {rigs.error && (
              <span className="normal-case text-body text-accent" role="alert">
                {rigs.error}
              </span>
            )}
            <span className="text-label uppercase tracking-wider text-fg-faint">
              {showClosed ? BEADS.allStatuses : BEADS.openWork}
            </span>
            {readOnly && <ReadOnlyBadge />}
            <Button
              type="button"
              size="sm"
              title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
              onClick={openCreateBead}
              disabled={readOnly || agents.loading || agentItems.length === 0}
            >
              {BEADS.newBead}
            </Button>
            <Button size="sm" onClick={() => void refresh()} disabled={loading}>
              {loading && !hasLoadedBoard
                ? BEADS.loading
                : loading
                  ? BEADS.refreshing
                  : BEADS.refresh}
            </Button>
          </>
        }
      />

      <div className="space-y-2 mb-6 text-body text-fg-muted max-w-prose">
        {isTruncated && (
          <p className="text-warn">
            <StatusBadge
              tone="warn"
              label={BEADS.truncated(upstreamFetched, upstreamTotal, fetchLimit ?? '?')}
            />
          </p>
        )}
        {rigFilter !== RIG_FILTER_ALL && (
          <p>
            {BEADS.rigFilterPrefix} <span className="text-accent">{rigFilter}</span>
            {BEADS.rigFilterSuffix}{' '}
            <button
              type="button"
              onClick={() => setRigFilter(RIG_FILTER_ALL)}
              className="text-fg-muted hover:text-fg focus-mark underline decoration-dotted underline-offset-2 rounded-sm"
            >
              {BEADS.clear}
            </button>
          </p>
        )}
        {actionMessage && (
          <p
            className={actionMessage.tone === 'error' ? 'text-accent' : 'text-fg-muted'}
            role={actionMessage.tone === 'error' ? 'alert' : 'status'}
          >
            {actionMessage.text}
          </p>
        )}
      </div>

      <div className="mb-6 space-y-3">
        <ListSearchBar
          value={filters.search}
          onChange={filters.setSearch}
          placeholder={BEADS.searchPlaceholder}
          matchCount={filters.totalMatches}
          totalCount={filteredRows.length}
          ariaLabel={BEADS.searchAria}
        />
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-3">
          <FilterChips
            chips={requestChips}
            activeIds={requestStatus}
            onToggle={toggleRequestStatus}
            legend={BEADS.requestStatusLegend}
          />
          {dispatchRigOptions.length > 1 && (
            <label className="flex items-baseline gap-2 text-label">
              <span className="uppercase tracking-wider text-fg-muted">{BEADS.rig}</span>
              <select
                value={rigFilter}
                onChange={(event) => setRigFilter(event.target.value)}
                aria-label={BEADS.rigFilterAria}
                className="text-label uppercase tracking-wider text-fg-muted bg-transparent border-0 focus-mark cursor-pointer hover:text-fg transition-colors duration-150 ease-out-quart"
              >
                <option value={RIG_FILTER_ALL}>{BEADS.allRigs}</option>
                {dispatchRigOptions.map((rig) => (
                  <option key={rig} value={rig}>
                    {rig}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {!hasLoadedBoard && loading ? (
        <p className="text-body text-fg-muted italic">{BEADS.loadingBeads}</p>
      ) : visibleGroups.groups.length === 0 &&
        visibleGroups.loose.length === 0 &&
        visibleOrphans.length === 0 ? (
        <p className="text-body text-fg-muted italic">
          {filters.search.length > 0 ? BEADS.noMatch : BEADS.queueEmpty}
        </p>
      ) : (
        <BeadGroupList
          groups={visibleGroups.groups}
          loose={visibleGroups.loose}
          looseMineCount={visibleGroups.looseMineCount}
          mineOf={mineOf}
          orphans={visibleOrphans}
          onOpenBead={setSelectedId}
          graph={graph}
          selectedId={selectedId}
          refreshToken={data}
          attentionSeverity={beadAttentionSeverity}
          noteOf={beadNoteOf}
          onSelect={selectBead}
        />
      )}

      <BeadDetailModal
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        beadId={selectedId}
        initialBead={selectedBead}
        depNode={selectedNode}
        sessions={sessionItems}
        onOpenBead={setSelectedId}
        renderActions={renderBeadActions}
      />

      <Modal
        open={closing !== null}
        onClose={() => {
          if (actionInFlight === null) setClosing(null);
        }}
        title={closing ? BEADS.closeTitle(closing.id) : BEADS.closeBead}
        caption={closing?.title}
        widthClass="max-w-xl"
        footer={
          <>
            <Button
              type="button"
              size="sm"
              tone="quiet"
              disabled={actionInFlight !== null}
              onClick={() => setClosing(null)}
            >
              {BEADS.cancel}
            </Button>
            <Button
              type="button"
              size="sm"
              tone="accent"
              title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
              disabled={readOnly || closing === null || actionInFlight !== null}
              onClick={() => {
                if (closing) void runClose(closing);
              }}
            >
              {BEADS.closeBead}
            </Button>
          </>
        }
      >
        <p className="text-body text-fg-muted">{BEADS.closeConfirm}</p>
      </Modal>

      <Modal
        open={creating}
        onClose={() => {
          if (!createInFlight) setCreating(false);
        }}
        title={BEADS.newBead}
        caption={BEADS.createAndSling}
        widthClass="max-w-2xl"
        footer={
          <>
            <Button
              type="button"
              size="sm"
              tone="quiet"
              disabled={createInFlight}
              onClick={() => setCreating(false)}
            >
              {BEADS.cancel}
            </Button>
            <Button
              type="submit"
              form="new-bead-form"
              size="sm"
              title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
              disabled={
                readOnly ||
                createInFlight ||
                newTitle.trim().length === 0 ||
                newAgent.trim().length === 0
              }
            >
              {createInFlight ? BEADS.creating : BEADS.createAndSling}
            </Button>
          </>
        }
      >
        <form
          id="new-bead-form"
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void createAndSling();
          }}
        >
          {createError && (
            <p className="text-accent" role="alert">
              {createError}
            </p>
          )}
          <label className="block space-y-2 text-body">
            <span className="text-label uppercase tracking-wider text-fg-muted">
              {BEADS.formTitle}
            </span>
            <input
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
              required
              className="w-full rounded-sm border border-rule bg-transparent px-3 py-2 text-body text-fg focus-mark"
            />
          </label>
          <label className="block space-y-2 text-body">
            <span className="text-label uppercase tracking-wider text-fg-muted">
              {BEADS.formBody}
            </span>
            <textarea
              value={newBody}
              onChange={(event) => setNewBody(event.target.value)}
              rows={5}
              className="w-full rounded-sm border border-rule bg-transparent px-3 py-2 text-body text-fg focus-mark"
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-2 text-body">
              <span className="text-label uppercase tracking-wider text-fg-muted">{BEADS.rig}</span>
              <select
                value={newRig}
                onChange={(event) => handleDispatchRigChange(event.target.value)}
                className="w-full rounded-sm border border-rule bg-transparent px-3 py-2 text-body text-fg focus-mark"
              >
                {/* Plasma City: always offer the city-wide choice so city-scoped
                    agents (the mayor) can be picked even when rigs exist. */}
                <option value="">{BEADS.allRigs}</option>
                {dispatchRigOptions.map((rig) => (
                  <option key={rig} value={rig}>
                    {rig}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-2 text-body">
              <span className="text-label uppercase tracking-wider text-fg-muted">
                {BEADS.formAgent}
              </span>
              <select
                value={newAgent}
                onChange={(event) => setNewAgent(event.target.value)}
                required
                className="w-full rounded-sm border border-rule bg-transparent px-3 py-2 text-body text-fg focus-mark"
              >
                {/* Plasma City: label by the sling target name — every agent in
                    a city can share one provider display_name (e.g. all "Pi
                    Coding Agent"), which made the choices indistinguishable. */}
                {filteredDispatchAgents.map((agent) => (
                  <option key={agent.name} value={agent.name} title={agent.display_name}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </form>
      </Modal>
    </section>
  );
}

function normalizeSelectedBeadParam(value: string | null): string | null {
  const clean = value?.trim();
  return clean && clean.length > 0 ? clean : null;
}

/** The city's mayor: `mayor`, or a pack-qualified name ending in `.mayor` / `/mayor`. */
function isMayorAgent(agent: { name: string }): boolean {
  const name = agent.name.trim();
  return name === 'mayor' || name.endsWith('.mayor') || name.endsWith('/mayor');
}

function buildSynopsis(
  filtered: ReadonlyArray<SupervisorBead>,
  totalShown: number,
  rigFilter: string,
  requests: string,
): string {
  if (rigFilter !== RIG_FILTER_ALL && filtered.length === 0) return BEADS.noBeadsOnRig(rigFilter);
  if (filtered.length === 0) return BEADS.queueEmptyShort;
  let summary = requests;
  if (rigFilter !== RIG_FILTER_ALL) summary = `${rigFilter}: ${summary}`;
  if (totalShown > filtered.length) summary += ` ${BEADS.showingOf(filtered.length, totalShown)}`;
  return summary;
}
