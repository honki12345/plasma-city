import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { PC_EVENT_PREFIX, SCOPE_REF_RE } from 'gas-city-dashboard-shared';
import type {
  FormulaRunDetail as FormulaRunDetailData,
  FormulaRunProgress,
  RunNodeStatus,
  FormulaRunPartialReason,
  RunScopeKind,
  RunSummary,
  SourceState,
} from 'gas-city-dashboard-shared';
import { Button } from '../components/Button';
import { PageHeader } from '../components/PageHeader';
import { RelatedEntities } from '../components/RelatedEntities';
import { BeadDetailModal } from '../components/BeadDetailModal';
import { FormulaRunDiagram } from '../components/run/FormulaRunDiagram';
import { FormulaRunTabs } from '../components/run/FormulaRunTabs';
import { RunRulesFlow } from '../components/run/RunRulesFlow';
import { StageLadder } from '../components/run/StageLadder';
import { useNow } from '../contexts/NowContext';
import { useGcEventRefresh } from '../hooks/useGcEvents';
import { runEventIdentity, formulaRunDetailEventMatches } from '../hooks/runEventIdentity';
import { useRunNodeSelection } from '../hooks/useRunNodeSelection';
import { useFormulaRunDetail } from '../hooks/useFormulaRunDetail';
import { useEntityLinks } from '../hooks/useEntityLinks';
import { getCached } from '../api/cache';
import { getActiveCity } from '../api/cityBase';
import { COMMON, NAV, runStatusLabel } from '../lib/ko/common';
import {
  RUN_DETAIL,
  formulaDetailFailureLabel,
  partialReasonLabel as partialReasonText,
} from '../lib/ko/runs';

const RUN_DETAIL_EVENT_PREFIXES = [PC_EVENT_PREFIX.bead, PC_EVENT_PREFIX.session] as const;
const NO_EVENT_PREFIXES: readonly string[] = [];

export function FormulaRunDetailPage() {
  const { runId } = useParams<{ runId: string }>();
  const [search] = useSearchParams();
  const parsedScope = parseScope(search);
  const scope = parsedScope.ok ? parsedScope.scope : undefined;
  const routeError = parsedScope.ok ? null : parsedScope.error;
  const initialNodeId = search.get('node');
  const routeSelectionKey = [
    runId ?? '',
    scope?.scopeKind ?? '',
    scope?.scopeRef ?? '',
    initialNodeId ?? '',
  ].join('\u0000');
  const runDetail = useFormulaRunDetail(
    routeError ? undefined : runId,
    scope?.scopeKind,
    scope?.scopeRef,
  );
  const readyRun = runDetail.kind === 'ready' ? runDetail : null;
  const detail = readyRun?.detail ?? null;
  // plasmacity-dashboard-9w3k: v1 / wisp runs are clickable in the run list but
  // have no graph.v2 step-detail view. The hook reports this as a distinct
  // 'unsupported' state (not a generic load failure) so we can render an honest
  // list-only message instead of the opaque "Formula run unavailable." dead-end.
  const unsupported = runDetail.kind === 'unsupported';
  // plasmacity-dashboard (Major 2): a raw 404 from the workflow endpoint (no
  // snapshot at all) is ambiguous — distinct from the reliable v1 'unsupported'
  // signal and from a generic transport failure. We surface it as its own honest
  // "detail snapshot not found" state instead of mislabeling it as v1.
  const notFound = runDetail.kind === 'not_found';
  const initialLoading = runDetail.kind === 'loading';
  const refreshing = readyRun !== null && readyRun.refreshState.kind === 'refreshing';
  const loading = initialLoading || refreshing;
  const loadError =
    runDetail.kind === 'failed'
      ? runDetail.error
      : readyRun !== null && readyRun.refreshState.kind === 'failed'
        ? readyRun.refreshState.error
        : null;

  // P4: the run detail streams (useFormulaRunDetail owns the per-run SSE stream,
  // which pushes the whole DTO with zero refetch), so a bead/session nudge only
  // needs to refresh detail when that stream is UNAVAILABLE — a runtime with no
  // EventSource, where detail would otherwise be fetched once then frozen.
  const streamActive = runDetail.streamActive;
  useGcEventRefresh(
    routeError ? NO_EVENT_PREFIXES : RUN_DETAIL_EVENT_PREFIXES,
    () => void runDetailNudgeRefresh(streamActive, runDetail.refresh),
    {
      matches: (event) => {
        const identity = runEventIdentity(event);
        // F4: before the detail loads (still warming, or the first load
        // failed), anchor the match on the ROUTE's runId. A printed deep link
        // lands here before the just-slung run's bead events exist, and
        // requiring a loaded detail meant those eventual events could never
        // nudge the page out of the failed state. An identity-less (ambient)
        // event also matches — a root bead's own events may carry no run
        // identity — mirroring the non-terminal ambient behavior below.
        if (detail === null) {
          return runId !== undefined && (identity.runIds.size === 0 || identity.runIds.has(runId));
        }
        if (detail.progress.terminal && identityIsAmbient(identity)) return false;
        return formulaRunDetailEventMatches(identity, {
          runId: detail.runId,
          rootBeadId: detail.rootBeadId,
        });
      },
    },
  );

  const pageError = routeError ?? loadError;
  // F4: while the initial load polls the graced warming 503 (reason
  // 'unknown_run': the projection is warm but has never seen this run — the
  // just-slung deep-link window, or a genuinely dead link), the interim copy
  // must be honest about BOTH possibilities instead of an anonymous spinner. A
  // reason-less warming 503 (the projection itself is cold-replaying) keeps
  // the plain loading copy: the run is not in doubt there.
  const warmingUnknownRun =
    runDetail.kind === 'loading' && runDetail.warming?.reason === 'unknown_run';
  const { selectedNodeId, selectedNode, toggleNode } = useRunNodeSelection(
    detail,
    initialNodeId,
    routeSelectionKey,
  );

  // Related entities (plasmacity-dashboard-j4x). Focus on the run's root
  // bead so the index surfaces the molecule members, sessions, and the
  // PR/issue this run is adopting.
  const links = useEntityLinks(detail?.rootBeadId ?? null);
  const [viewingBeadId, setViewingBeadId] = useState<string | null>(null);
  const now = useNow();
  const cityName = getActiveCity();

  // Optimistic skeleton (plasmacity-dashboard-wqsk, plasmacity-dashboard-i60u): when
  // the operator arrives from /runs the shared run-summary subscription has
  // already warmed this cache key with this run's lane (title + phase stages),
  // so paint that instantly instead of a blank spinner while the full detail
  // assembles. We CONSUME the cache directly and fire NO mount read of our own:
  // on a cold direct/refresh load the key is empty, so the skeleton is simply
  // absent and the lightweight loading state renders — the page no longer spends
  // a browser connection on a duplicate molecule(all=true)+feed cold scan (7-11s)
  // that would queue behind, and starve, the detail's own fast reads. The
  // always-mounted RunSummaryProvider remains the sole owner of this key's fetch.
  const [warmRunSummary] = useState<SourceState<RunSummary> | undefined>(() =>
    getCached(`runs:summary:${cityName ?? 'no-city'}`),
  );
  const skeletonLane = useMemo(() => {
    if (!runId) return null;
    const runsData =
      warmRunSummary && warmRunSummary.status !== 'error' ? warmRunSummary.data : null;
    if (runsData === null || runsData === undefined) return null;
    // plasmacity-dashboard-4xcv: blocked lanes live in their own bucket now, and
    // a blocked run is the most likely one the operator clicks into.
    return [...runsData.lanes, ...runsData.blockedLanes].find((lane) => lane.id === runId) ?? null;
  }, [warmRunSummary, runId]);

  const synopsis = detail
    ? RUN_DETAIL.synopsis(detail.progress.visibleNodeCount, summarizeNodeStatuses(detail.progress))
    : (initialLoading && !routeError) || unsupported || notFound
      ? undefined
      : RUN_DETAIL.unavailable;

  return (
    <section>
      <PageHeader
        title={detail?.title ?? RUN_DETAIL.title}
        synopsis={synopsis}
        meta={
          <>
            <Link
              to="/runs"
              className="focus-mark text-label uppercase tracking-wider text-fg-muted hover:text-fg"
            >
              {NAV.runs}
            </Link>
            {pageError && detail && (
              <span className="normal-case text-body text-accent" role="alert">
                {pageError}
              </span>
            )}
            {detail && (
              <span className="text-label uppercase tracking-wider text-fg-faint tnum">
                {snapshotLabel(detail)}
              </span>
            )}
            <Button
              size="sm"
              onClick={() => void runDetail.refresh()}
              disabled={loading || Boolean(routeError)}
            >
              {refreshing ? COMMON.refreshing : COMMON.refresh}
            </Button>
          </>
        }
      />

      {loading && !routeError && !detail ? (
        skeletonLane ? (
          <>
            <StageLadder stages={skeletonLane.stages} label={skeletonLane.title} />
            <p className="text-body text-fg-muted italic mt-8">{RUN_DETAIL.loadingDetail}</p>
          </>
        ) : warmingUnknownRun ? (
          <p className="text-body text-fg-muted italic" role="status">
            {RUN_DETAIL.warmingUnknown}
          </p>
        ) : (
          <p className="text-body text-fg-muted italic">{RUN_DETAIL.loadingRun}</p>
        )
      ) : unsupported ? (
        <p className="text-body text-fg-muted" role="status">
          {RUN_DETAIL.unsupported}
        </p>
      ) : notFound ? (
        <p className="text-body text-fg-muted" role="status">
          {RUN_DETAIL.notFound}
        </p>
      ) : pageError && !detail ? (
        <p className="text-body text-accent" role="alert">
          {pageError}
        </p>
      ) : readyRun ? (
        <>
          <RunMetadata detail={readyRun.detail} />
          <StageLadder stages={readyRun.detail.stages} label={readyRun.detail.title} />
          <FormulaRunPartialNotice detail={readyRun.detail} />
          <RunRulesFlow
            rootBeadId={readyRun.detail.rootBeadId}
            formulaName={
              readyRun.detail.formula.kind === 'known' ? readyRun.detail.formula.name : undefined
            }
          />
          <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,0.95fr)_minmax(22rem,1.05fr)]">
            <FormulaRunDiagram
              detail={readyRun.detail}
              selectedNodeId={selectedNodeId}
              onToggleNode={toggleNode}
            />
            <FormulaRunTabs selectedNode={selectedNode} />
          </div>
          <RelatedEntities
            view={links.view}
            loading={links.loading}
            error={links.error}
            now={now}
            onOpenBead={setViewingBeadId}
          />
          <BeadDetailModal
            open={viewingBeadId !== null}
            onClose={() => setViewingBeadId(null)}
            beadId={viewingBeadId}
            onOpenBead={setViewingBeadId}
          />
        </>
      ) : null}
    </section>
  );
}

/**
 * The bead/session nudge callback (P4). When the per-run detail stream is live it
 * carries the whole detail on its own, so a nudge does not re-GET it (avoiding a
 * double detail refetch). When the stream is UNAVAILABLE (a runtime with no
 * EventSource), detail would freeze after first paint, so the nudge refreshes it.
 * Exported so the branch is unit-tested directly without the coupled EventSource
 * harness.
 */
export function runDetailNudgeRefresh(
  streamActive: boolean,
  refreshDetail: () => Promise<void>,
): Promise<void> {
  return streamActive ? Promise.resolve() : refreshDetail();
}

function identityIsAmbient(identity: ReturnType<typeof runEventIdentity>): boolean {
  return identity.runIds.size === 0 && identity.rootBeadIds.size === 0;
}

function RunMetadata({ detail }: { detail: FormulaRunDetailData }) {
  const formulaDetail = formulaDetailLabel(detail.formulaDetail);
  return (
    <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
      <FormulaMeta formula={detail.formula} />
      {formulaDetail !== null && (
        <Meta label={RUN_DETAIL.metaFormulaDetail} value={formulaDetail} />
      )}
      <Meta label={RUN_DETAIL.metaRoot} value={detail.rootBeadId} />
      <Meta label={RUN_DETAIL.metaScope} value={`${detail.scopeKind}:${detail.scopeRef}`} />
      <Meta
        label={RUN_DETAIL.metaStore}
        value={detail.resolvedRootStore || detail.rootStoreRef || COMMON.unknown}
      />
    </dl>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-label uppercase tracking-wider text-fg-faint">{label}</dt>
      <dd className="text-body text-fg break-all tnum">{value}</dd>
    </div>
  );
}

const TITLE_FALLBACK_TOOLTIP = RUN_DETAIL.titleFallbackTooltip;

/**
 * Render the formula metadata cell with provenance.
 *
 * plasmacity-dashboard-e7hj: when the backend resolved the formula name via
 * the gated title fallback (source === 'title_fallback') we surface that
 * in a warn tone with an explanatory aside, matching the Health.tsx
 * "not reported by supervisor" precedent (PR #36). Per DESIGN.md's
 * "States have words" rule the warn tone is paired with a short textual
 * correlate ("inferred from bead title") and the longer explanation
 * lives in the native tooltip so the cell stays legible in greyscale.
 */
function FormulaMeta({ formula }: { formula: FormulaRunDetailData['formula'] }) {
  if (formula.kind !== 'known') {
    return <Meta label={COMMON.formula} value={RUN_DETAIL.metadataMissing} />;
  }
  switch (formula.source) {
    case 'metadata':
      return <Meta label={COMMON.formula} value={formula.name} />;
    case 'title_fallback':
      return (
        <div>
          <dt className="text-label uppercase tracking-wider text-fg-faint">{COMMON.formula}</dt>
          <dd
            className="text-body text-warn break-all tnum"
            title={TITLE_FALLBACK_TOOLTIP}
            aria-label={`${formula.name} (${TITLE_FALLBACK_TOOLTIP})`}
          >
            {formula.name}
            <span className="ml-2 text-label uppercase tracking-wider text-warn">
              {RUN_DETAIL.inferredFromTitle}
            </span>
          </dd>
        </div>
      );
    default: {
      // Exhaustiveness: a new RunFormulaSource variant must declare its
      // own render path — falling through to a default warn tone would
      // silently misrepresent its provenance.
      const _exhaustive: never = formula.source;
      return _exhaustive;
    }
  }
}

function snapshotLabel(detail: FormulaRunDetailData): string {
  return detail.snapshotEventSeq.kind === 'known'
    ? RUN_DETAIL.snapshotSeq(detail.snapshotVersion, detail.snapshotEventSeq.seq)
    : RUN_DETAIL.snapshot(detail.snapshotVersion);
}

function formulaDetailLabel(formulaDetail: FormulaRunDetailData['formulaDetail']): string | null {
  if (formulaDetail.kind === 'available')
    return RUN_DETAIL.formulaDetailAvailable(formulaDetail.target);
  if (formulaDetail.reason === 'missing_formula_metadata') return null;
  if (formulaDetail.reason === 'missing_run_target')
    return RUN_DETAIL.formulaDetailMissingTarget(formulaDetail.name);
  return RUN_DETAIL.formulaDetailFailure(
    formulaDetailFailureLabel(formulaDetail.failure),
    formulaDetail.target,
  );
}

function FormulaRunPartialNotice({ detail }: { detail: FormulaRunDetailData }) {
  if (detail.completeness.kind !== 'partial') return null;
  const reasons = pageLevelPartialReasons(detail.completeness.reasons);
  if (reasons.length === 0) return null;
  return (
    <p className="mt-5 text-label uppercase tracking-wider text-warn" role="status">
      {RUN_DETAIL.partialData} {partialReasonsLabel(reasons)}.
    </p>
  );
}

function pageLevelPartialReasons(
  reasons: readonly FormulaRunPartialReason[],
): FormulaRunPartialReason[] {
  return reasons.filter((reason) => !isFormulaDetailPartialReason(reason));
}

function isFormulaDetailPartialReason(reason: FormulaRunPartialReason): boolean {
  switch (reason) {
    case 'formula_detail_missing_formula_metadata':
    case 'formula_detail_missing_run_target':
    case 'formula_detail_fetch_failed':
      return true;
    case 'supervisor_snapshot_partial':
    case 'runtime_bead_read_failed':
    case 'session_list_failed':
      return false;
  }
}

function partialReasonsLabel(reasons: readonly FormulaRunPartialReason[]): string {
  return reasons.map(partialReasonLabel).join(', ');
}

function partialReasonLabel(reason: FormulaRunPartialReason): string {
  return partialReasonText(reason);
}

type ScopeParseResult =
  | { ok: true; scope?: { scopeKind: RunScopeKind; scopeRef: string } }
  | { ok: false; error: string };

function parseScope(search: URLSearchParams): ScopeParseResult {
  const rawKinds = search.getAll('scope_kind');
  const rawRefs = search.getAll('scope_ref');
  if (rawKinds.length > 1 || rawRefs.length > 1) {
    return { ok: false, error: RUN_DETAIL.invalidScope };
  }

  const rawKind = rawKinds[0];
  const rawRef = rawRefs[0];
  if (rawKind === undefined && rawRef === undefined) return { ok: true };

  // Reject a half-specified scope (one of kind/ref present) rather than
  // silently dropping it — the backend rejects the same input as a 400, so
  // failing closed here keeps a truncated deep link from loading the WRONG
  // (default city) run instead of erroring.
  if (rawKind === undefined || rawRef === undefined) {
    return { ok: false, error: RUN_DETAIL.invalidScope };
  }

  if (rawKind !== 'city' && rawKind !== 'rig') {
    return { ok: false, error: RUN_DETAIL.invalidScope };
  }
  if (!SCOPE_REF_RE.test(rawRef)) {
    return { ok: false, error: RUN_DETAIL.invalidScope };
  }

  return { ok: true, scope: { scopeKind: rawKind, scopeRef: rawRef } };
}

function summarizeNodeStatuses(progress: FormulaRunProgress): string {
  const parts = [
    statusSummaryPart(progress, ['active', 'running'], runStatusLabel('running')),
    statusSummaryPart(progress, ['completed', 'done'], runStatusLabel('done')),
    statusSummaryPart(progress, 'ready', runStatusLabel('ready')),
    statusSummaryPart(progress, 'blocked', runStatusLabel('blocked')),
    statusSummaryPart(progress, 'failed', runStatusLabel('failed')),
    statusSummaryPart(progress, 'skipped', runStatusLabel('skipped')),
    statusSummaryPart(progress, 'pending', runStatusLabel('pending')),
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(', ') : RUN_DETAIL.noNodeStatus;
}

function statusSummaryPart(
  progress: FormulaRunProgress,
  statuses: RunNodeStatus | readonly RunNodeStatus[],
  label: string,
): string | null {
  const keys: readonly RunNodeStatus[] = typeof statuses === 'string' ? [statuses] : statuses;
  const count = keys.reduce((sum, status) => sum + (progress.statusCounts[status] ?? 0), 0);
  return count > 0 ? RUN_DETAIL.statusPart(label, count) : null;
}
