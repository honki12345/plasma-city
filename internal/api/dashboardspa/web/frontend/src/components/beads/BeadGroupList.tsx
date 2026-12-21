import { useEffect, useMemo, useState } from 'react';
import type { BadgeSeverity } from '../../attention/compose';
import { getActiveCity } from '../../api/cityBase';
import { attentionListItemProps } from '../../attention/routeHighlight';
import { useCachedData } from '../../hooks/useCachedData';
import type { BeadGraph } from '../../lib/beadGraph';
import { beadsByRun, mergeBeads, type BeadGroup } from '../../lib/beadGroups';
import { BEADS } from '../../lib/ko/beads';
import { listSupervisorGroupBeads, type SupervisorBead } from '../../supervisor/beadReads';
import { Button } from '../Button';
import { StatusBadge } from '../StatusBadge';
import { BeadBoardRow } from './BeadBoardRow';
import { BeadGroupGraph, statusGlyph } from './BeadGroupGraph';

// The 카드 tab body (ca-l7x0z): one row per dependency group, in place of the
// old status board. A row names the request (or the group's best title), how
// many beads it holds and which of them are in progress right now. Clicking
// the row unfolds the group's full dependency graph right under it, across
// the page width; any number of rows can be open at once. Beads with no
// dependency sit in one trailing 「따로 있는 비즈」 row.
//
// ca-y1mxzx: the separate 「내 차례」 list above is gone — a request waiting on
// the operator is its own row here, tagged 내 차례 with one line saying why it
// waits and a button straight to the card to answer (「결정 열기」). The page
// orders those rows first. A request carried by two runs (a continued `.2`)
// is one row whose graph shows each run, one above the other.

/** Why a row's request waits on the operator, as the page phrased it. */
export interface RowMine {
  /** The one line under the title (「결정 기다림 14시간째 · 기획」). */
  line: string;
  /** The card to open to act on it. */
  beadId: string | null;
  /** A decision to answer (「결정 열기」) rather than a card to look at (「열기」). */
  decision: boolean;
  severity: BadgeSeverity;
}

interface BeadGroupListProps {
  groups: readonly BeadGroup[];
  loose: readonly SupervisorBead[];
  /** Shared board graph (for the loose rows' needs/blocks counts). */
  graph: BeadGraph;
  selectedId: string | null;
  /** Changes whenever the board list is re-read, so open groups re-read too. */
  refreshToken: unknown;
  attentionSeverity?: (beadId: string) => BadgeSeverity | null;
  noteOf?: (beadId: string) => string | null;
  onSelect: (bead: SupervisorBead) => void;
  /** 내 차례 per row (group key), when the request waits on the operator. */
  mineOf?: (groupKey: string) => RowMine | null;
  /** Loose beads waiting on the operator (marks the folded line 「내 차례 N」). */
  looseMineCount?: number;
  /** 내 차례 entries whose card is not listed at all (shown first, one line each). */
  orphans?: ReadonlyArray<{ id: string; title: string; mine: RowMine }>;
  /** Open a card's detail by id (the 「결정 열기」 button). */
  onOpenBead?: (beadId: string) => void;
}

export const LOOSE_KEY = '__loose__';

export function BeadGroupList({
  groups,
  loose,
  graph,
  selectedId,
  refreshToken,
  attentionSeverity,
  noteOf,
  onSelect,
  mineOf,
  orphans = [],
  looseMineCount = 0,
  onOpenBead,
}: BeadGroupListProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  // A selected bead (deep link, attention panel) unfolds the row it lives in,
  // so the selection is visible on the page and not only in the modal.
  useEffect(() => {
    if (selectedId === null) return;
    const owner =
      groups.find(
        (g) =>
          g.requests.some((r) => r.id === selectedId) || g.beads.some((b) => b.id === selectedId),
      )?.key ?? (loose.some((b) => b.id === selectedId) ? LOOSE_KEY : null);
    if (owner === null) return;
    setExpanded((prev) => (prev.has(owner) ? prev : new Set([...prev, owner])));
  }, [groups, loose, selectedId]);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <ul aria-label={BEADS.groupsAria} className="space-y-2">
      {orphans.map((orphan) => (
        <li
          key={orphan.id}
          {...attentionListItemProps(orphan.mine.severity)}
          className={`border border-rule rounded-sm ${attentionListItemProps(orphan.mine.severity).className ?? ''}`}
        >
          <div className="flex items-start gap-2 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="whitespace-normal break-words text-title text-fg">{orphan.title}</p>
              <MineLine mine={orphan.mine} />
            </div>
            <MineButton mine={orphan.mine} onOpenBead={onOpenBead} />
          </div>
        </li>
      ))}
      {groups.map((group) => (
        <GroupRow
          key={group.key}
          mine={mineOf?.(group.key) ?? null}
          {...(onOpenBead === undefined ? {} : { onOpenBead })}
          group={group}
          open={expanded.has(group.key)}
          onToggle={() => toggle(group.key)}
          selectedId={selectedId}
          refreshToken={refreshToken}
          {...(attentionSeverity === undefined ? {} : { attentionSeverity })}
          {...(noteOf === undefined ? {} : { noteOf })}
          onSelect={onSelect}
        />
      ))}
      {loose.length > 0 && (
        <li className="border border-rule rounded-sm">
          <button
            type="button"
            onClick={() => toggle(LOOSE_KEY)}
            aria-expanded={expanded.has(LOOSE_KEY)}
            title={BEADS.looseHint}
            className="flex w-full items-baseline gap-2 px-3 py-2 text-left focus-mark rounded-sm hover:bg-surface-tint/60"
          >
            <span aria-hidden="true" className="text-fg-faint">
              {expanded.has(LOOSE_KEY) ? '▾' : '▸'}
            </span>
            <span className="text-title text-fg">{BEADS.looseTitle}</span>
            <span className="text-label tnum text-fg-muted">{BEADS.groupCount(loose.length)}</span>
            {looseMineCount > 0 && (
              <StatusBadge tone="warn" label={BEADS.looseNeedsYou(looseMineCount)} />
            )}
          </button>
          {expanded.has(LOOSE_KEY) && (
            <ul className="space-y-1 px-3 pb-3">
              {loose.map((bead) => {
                const node = graph.nodes.get(bead.id);
                if (!node) return null;
                return (
                  <BeadBoardRow
                    key={bead.id}
                    node={node}
                    selected={bead.id === selectedId}
                    attentionSeverity={attentionSeverity?.(bead.id) ?? null}
                    note={noteOf?.(bead.id) ?? null}
                    onSelect={() => onSelect(bead)}
                  />
                );
              })}
            </ul>
          )}
        </li>
      )}
    </ul>
  );
}

function MineLine({ mine }: { mine: RowMine }) {
  return (
    <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-label">
      <StatusBadge tone={mine.severity === 'attention' ? 'stuck' : 'warn'} label={BEADS.needsYou} />
      <span className="min-w-0 whitespace-normal break-words text-fg">{mine.line}</span>
    </span>
  );
}

function MineButton({
  mine,
  onOpenBead,
}: {
  mine: RowMine;
  onOpenBead: ((beadId: string) => void) | undefined;
}) {
  const beadId = mine.beadId;
  if (beadId === null || onOpenBead === undefined) return null;
  return (
    <Button
      type="button"
      size="sm"
      tone="quiet"
      title={BEADS.openTitle(beadId)}
      onClick={() => onOpenBead(beadId)}
    >
      {mine.decision ? BEADS.openDecision : BEADS.open}
    </Button>
  );
}

function GroupRow({
  mine,
  onOpenBead,
  group,
  open,
  onToggle,
  selectedId,
  refreshToken,
  attentionSeverity,
  noteOf,
  onSelect,
}: {
  group: BeadGroup;
  open: boolean;
  onToggle: () => void;
  selectedId: string | null;
  refreshToken: unknown;
  attentionSeverity?: (beadId: string) => BadgeSeverity | null;
  noteOf?: (beadId: string) => string | null;
  onSelect: (bead: SupervisorBead) => void;
  mine: RowMine | null;
  onOpenBead?: (beadId: string) => void;
}) {
  const label = `${group.titleId} ${group.title}`;
  const runs = useMemo(() => beadsByRun(group), [group]);
  // Whole-run reads per run (expanded graphs), so the count covers every run.
  const [wholeByRun, setWholeByRun] = useState<
    Readonly<Record<string, readonly SupervisorBead[] | null>>
  >({});
  const runKeys = runs.map((run, index) => run.rootId ?? `${group.key}#${index}`);
  const runKeysSig = runKeys.join('\n');
  // One stable setter per run: the graph body re-reports through it on every
  // change, so a fresh function each render would loop.
  const wholeSetters = useMemo(
    () =>
      new Map(
        runKeysSig
          .split('\n')
          .map((runKey) => [
            runKey,
            (beads: readonly SupervisorBead[] | null) =>
              setWholeByRun((prev) =>
                prev[runKey] === beads ? prev : { ...prev, [runKey]: beads },
              ),
          ]),
      ),
    [runKeysSig],
  );
  const wholes = runKeys.map((runKey) => wholeByRun[runKey] ?? null);
  const anyWhole = wholes.some((w) => w !== null);
  const count = runs.reduce(
    (sum, run, index) => sum + (wholes[index]?.length ?? run.beads.length),
    0,
  );
  const closed = anyWhole
    ? wholes.reduce((sum, w) => sum + (w?.filter((b) => b.status === 'closed').length ?? 0), 0)
    : 0;
  const resultTitle = group.request?.metadata?.['inbox.result_title']?.trim() ?? '';
  // The row carries the strongest attention mark of its beads, so a folded
  // group still shows that something inside needs a look.
  let severity: BadgeSeverity | null = mine?.severity ?? null;
  for (const bead of [...group.requests, ...group.beads]) {
    const s = attentionSeverity?.(bead.id) ?? null;
    if (s === 'attention') {
      severity = s;
      break;
    }
    if (s === 'watch') severity = s;
  }
  const { className: attentionClassName = '', ...attentionProps } =
    attentionListItemProps(severity);

  return (
    <li
      {...attentionProps}
      className={`border rounded-sm ${open ? 'border-fg-muted' : 'border-rule'} ${attentionClassName}`}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          title={open ? BEADS.groupCollapse(label) : BEADS.groupExpand(label)}
          className="block min-w-0 flex-1 px-3 py-2 text-left focus-mark rounded-sm hover:bg-surface-tint/60"
        >
          <span className="flex items-baseline gap-2">
            <span aria-hidden="true" className="text-fg-faint">
              {open ? '▾' : '▸'}
            </span>
            <span className="min-w-0 whitespace-normal break-words text-title text-fg">
              <span className="tnum font-medium">{group.titleId}</span>{' '}
              {group.request && (
                <span className="text-label text-fg-faint">{BEADS.requestTag} </span>
              )}
              <span>{group.title}</span>
            </span>
          </span>
          {mine !== null && (
            <span className="block pl-5">
              <MineLine mine={mine} />
            </span>
          )}
          <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 pl-5 text-label text-fg-muted">
            {/* A finished request read on its own has no beads listed until
                its graph is opened — no 「비즈 0장」 then. */}
            {(count > 0 || anyWhole) && (
              <span className="tnum">
                {BEADS.groupCount(count)}
                {closed > 0 && ` · ${BEADS.groupClosedCount(closed)}`}
              </span>
            )}
            {group.done ? (
              <span className="text-fg-faint">
                {BEADS.groupDone}
                {resultTitle.length > 0 && ` · ${resultTitle}`}
              </span>
            ) : group.inProgress.length === 0 ? (
              <span className="text-fg-faint">{BEADS.groupNoInProgress}</span>
            ) : (
              group.inProgress.map((bead) => {
                const note = noteOf?.(bead.id) ?? null;
                return (
                  <span key={bead.id} className="whitespace-normal break-words">
                    {statusGlyph(bead.status)} {BEADS.groupInProgress}:{' '}
                    <span className="tnum text-fg">{bead.id}</span> {bead.title}
                    {note !== null && note.length > 0 && (
                      <span className="text-fg-faint"> · {note}</span>
                    )}
                  </span>
                );
              })
            )}
          </span>
        </button>
        {mine !== null && (
          <div className="shrink-0 py-2 pr-3">
            <MineButton mine={mine} onOpenBead={onOpenBead} />
          </div>
        )}
      </div>
      {open && (
        <div className="space-y-4 px-3 pb-3">
          {runs.map((run, index) => {
            const runKey = runKeys[index] ?? group.key;
            const onWhole = wholeSetters.get(runKey);
            if (onWhole === undefined) return null;
            return (
              <GroupGraphBody
                key={runKey}
                cacheKey={run.rootId ?? group.key}
                rootId={run.rootId}
                beads={run.beads}
                label={runs.length > 1 && run.rootId !== null ? `${label} · ${run.rootId}` : label}
                caption={runs.length > 1 ? BEADS.groupRunCaption(index + 1, run.rootId) : null}
                selectedId={selectedId}
                refreshToken={refreshToken}
                onWhole={onWhole}
                {...(attentionSeverity === undefined ? {} : { attentionSeverity })}
                {...(noteOf === undefined ? {} : { noteOf })}
                onSelect={onSelect}
              />
            );
          })}
        </div>
      )}
    </li>
  );
}

function GroupGraphBody({
  cacheKey,
  rootId,
  beads: listed,
  label,
  caption,
  selectedId,
  refreshToken,
  onWhole,
  attentionSeverity,
  noteOf,
  onSelect,
}: {
  cacheKey: string;
  rootId: string | null;
  beads: readonly SupervisorBead[];
  label: string;
  caption: string | null;
  selectedId: string | null;
  refreshToken: unknown;
  onWhole: (beads: readonly SupervisorBead[] | null) => void;
  attentionSeverity?: (beadId: string) => BadgeSeverity | null;
  noteOf?: (beadId: string) => string | null;
  onSelect: (bead: SupervisorBead) => void;
}) {
  const city = getActiveCity() ?? 'no-city';
  // The board list is open-only; the expanded graph reads the whole workflow
  // (closed steps included) so the group is drawn to the end.
  const whole = useCachedData<SupervisorBead[] | null>(
    `beads:group:${city}:${cacheKey}`,
    (signal) =>
      rootId === null ? Promise.resolve(null) : listSupervisorGroupBeads(rootId, signal),
  );
  const { refresh } = whole;
  const [firstToken] = useState(refreshToken);
  useEffect(() => {
    if (refreshToken !== firstToken) void refresh();
  }, [refreshToken, firstToken, refresh]);

  const beads = useMemo(
    () => (whole.data ? mergeBeads(listed, whole.data) : [...listed]),
    [listed, whole.data],
  );
  useEffect(() => {
    onWhole(whole.data ? beads : null);
    return () => onWhole(null);
  }, [beads, onWhole, whole.data]);

  return (
    <div>
      {caption !== null && <p className="mb-1 text-label text-fg-muted">{caption}</p>}
      {rootId !== null && whole.data === undefined && whole.loading && (
        <p className="mt-2 text-label text-fg-faint">{BEADS.groupLoading}</p>
      )}
      {rootId !== null && whole.error !== null && (
        <p className="mt-2 text-label text-warn" role="status">
          {BEADS.groupLoadFailed}
        </p>
      )}
      <BeadGroupGraph
        title={label}
        beads={beads}
        selectedId={selectedId}
        {...(attentionSeverity === undefined ? {} : { attentionSeverity })}
        {...(noteOf === undefined ? {} : { noteOf })}
        onSelect={onSelect}
      />
    </div>
  );
}
