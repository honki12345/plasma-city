import { useEffect, useMemo, useState } from 'react';
import type { BadgeSeverity } from '../../attention/compose';
import { getActiveCity } from '../../api/cityBase';
import { attentionListItemProps } from '../../attention/routeHighlight';
import { useCachedData } from '../../hooks/useCachedData';
import type { BeadGraph } from '../../lib/beadGraph';
import { mergeBeads, type BeadGroup } from '../../lib/beadGroups';
import { BEADS } from '../../lib/ko/beads';
import { listSupervisorGroupBeads, type SupervisorBead } from '../../supervisor/beadReads';
import { BeadBoardRow } from './BeadBoardRow';
import { BeadGroupGraph, statusGlyph } from './BeadGroupGraph';

// The 카드 tab body (ca-l7x0z): one row per dependency group, in place of the
// old status board. A row names the request (or the group's best title), how
// many beads it holds and which of them are in progress right now. Clicking
// the row unfolds the group's full dependency graph right under it, across
// the page width; any number of rows can be open at once. Beads with no
// dependency sit in one trailing 「따로 있는 비즈」 row.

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
}: BeadGroupListProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  // A selected bead (deep link, attention panel) unfolds the row it lives in,
  // so the selection is visible on the page and not only in the modal.
  useEffect(() => {
    if (selectedId === null) return;
    const owner =
      groups.find((g) => g.request?.id === selectedId || g.beads.some((b) => b.id === selectedId))
        ?.key ?? (loose.some((b) => b.id === selectedId) ? LOOSE_KEY : null);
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
      {groups.map((group) => (
        <GroupRow
          key={group.key}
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

function GroupRow({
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
}) {
  const label = `${group.titleId} ${group.title}`;
  const [whole, setWhole] = useState<readonly SupervisorBead[] | null>(null);
  const count = whole?.length ?? group.beads.length;
  const closed = whole?.filter((b) => b.status === 'closed').length ?? 0;
  // The row carries the strongest attention mark of its beads, so a folded
  // group still shows that something inside needs a look.
  let severity: BadgeSeverity | null = null;
  for (const bead of group.request ? [group.request, ...group.beads] : group.beads) {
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
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={open ? BEADS.groupCollapse(label) : BEADS.groupExpand(label)}
        className="block w-full px-3 py-2 text-left focus-mark rounded-sm hover:bg-surface-tint/60"
      >
        <span className="flex items-baseline gap-2">
          <span aria-hidden="true" className="text-fg-faint">
            {open ? '▾' : '▸'}
          </span>
          <span className="min-w-0 whitespace-normal break-words text-title text-fg">
            <span className="tnum font-medium">{group.titleId}</span>{' '}
            {group.request && <span className="text-label text-fg-faint">{BEADS.requestTag} </span>}
            <span>{group.title}</span>
          </span>
        </span>
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 pl-5 text-label text-fg-muted">
          <span className="tnum">
            {BEADS.groupCount(count)}
            {closed > 0 && ` · ${BEADS.groupClosedCount(closed)}`}
          </span>
          {group.inProgress.length === 0 ? (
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
      {open && (
        <div className="px-3 pb-3">
          <GroupGraphBody
            group={group}
            label={label}
            selectedId={selectedId}
            refreshToken={refreshToken}
            onWhole={setWhole}
            {...(attentionSeverity === undefined ? {} : { attentionSeverity })}
            {...(noteOf === undefined ? {} : { noteOf })}
            onSelect={onSelect}
          />
        </div>
      )}
    </li>
  );
}

function GroupGraphBody({
  group,
  label,
  selectedId,
  refreshToken,
  onWhole,
  attentionSeverity,
  noteOf,
  onSelect,
}: {
  group: BeadGroup;
  label: string;
  selectedId: string | null;
  refreshToken: unknown;
  onWhole: (beads: readonly SupervisorBead[] | null) => void;
  attentionSeverity?: (beadId: string) => BadgeSeverity | null;
  noteOf?: (beadId: string) => string | null;
  onSelect: (bead: SupervisorBead) => void;
}) {
  const city = getActiveCity() ?? 'no-city';
  const rootId = group.rootId;
  // The board list is open-only; the expanded graph reads the whole workflow
  // (closed steps included) so the group is drawn to the end.
  const whole = useCachedData<SupervisorBead[] | null>(
    `beads:group:${city}:${rootId ?? group.key}`,
    (signal) =>
      rootId === null ? Promise.resolve(null) : listSupervisorGroupBeads(rootId, signal),
  );
  const { refresh } = whole;
  const [firstToken] = useState(refreshToken);
  useEffect(() => {
    if (refreshToken !== firstToken) void refresh();
  }, [refreshToken, firstToken, refresh]);

  const beads = useMemo(
    () => (whole.data ? mergeBeads(group.beads, whole.data) : group.beads),
    [group.beads, whole.data],
  );
  useEffect(() => {
    onWhole(whole.data ? beads : null);
    return () => onWhole(null);
  }, [beads, onWhole, whole.data]);

  return (
    <>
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
    </>
  );
}
