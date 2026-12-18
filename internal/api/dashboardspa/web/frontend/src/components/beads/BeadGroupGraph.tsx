import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SupervisorBead } from '../../supervisor/beadReads';
import type { BadgeSeverity } from '../../attention/compose';
import { attentionListItemProps } from '../../attention/routeHighlight';
import { isBlockingKind, layoutGroup, type GroupEdge } from '../../lib/beadGroups';
import { BEADS, depKindLabel } from '../../lib/ko/beads';
import { beadStatusLabel } from '../../lib/ko/common';

// One dependency group drawn whole (ca-l7x0z): box = one bead (id, title,
// type, status — never folded into stages or hidden), arrow = one dependency
// (blocking kinds solid, `tracks` and other soft links dotted). Status is a
// shape, not a colour: in progress = filled box, open = empty box, blocked =
// dashed box, closed = faded. Hovering a box thickens its own arrows and
// shows a small info card; clicking opens the existing bead detail modal.
//
// Boxes are laid out with ordinary DOM columns (titles wrap in full, so box
// heights vary) and wrap into bands at the page width; arrows are an SVG
// overlay measured from the rendered boxes.

interface Point {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface BeadGroupGraphProps {
  title: string;
  beads: readonly SupervisorBead[];
  selectedId: string | null;
  attentionSeverity?: (beadId: string) => BadgeSeverity | null;
  noteOf?: (beadId: string) => string | null;
  onSelect: (bead: SupervisorBead) => void;
}

export function statusGlyph(status: string): string {
  switch (status) {
    case 'in_progress':
      return '●';
    case 'closed':
      return '✓';
    case 'blocked':
      return '⊘';
    default:
      return '○';
  }
}

function boxTone(status: string): string {
  // Boxes are opaque (bg-paper) so arrows passing behind never run through text.
  switch (status) {
    case 'in_progress':
      return 'bg-fg text-paper border-fg';
    case 'closed':
      return 'bg-paper border-rule text-fg-faint';
    case 'blocked':
      return 'bg-paper border-dashed border-fg-muted text-fg';
    default:
      return 'bg-paper border-fg-muted text-fg';
  }
}

/** Box width and gaps (px) — kept in sync with the Tailwind classes below. */
const BOX_W = 208; // w-52
const COL_GAP = 48; // gap-x-12
const BAND_GAP = 48; // gap-y-12
/** Horizontal step out of / into a box before an arrow turns. */
const ELBOW = 14;

/** How many columns fit in one band at this width (at least one). */
export function columnsPerBand(width: number): number {
  if (!(width > 0)) return Number.POSITIVE_INFINITY;
  return Math.max(1, Math.floor((width + COL_GAP) / (BOX_W + COL_GAP)));
}

/**
 * Arrow path from box `a` to box `b`. A forward arrow inside one band is a
 * smooth curve between facing sides; anything else (next/earlier band, or
 * backwards in the same band) leaves `a` on the right, runs along the gap
 * `gapY` between bands, and enters `b` from the left.
 */
export function edgePath(a: Point, b: Point, gapY: number | null): string {
  const ay = a.y + a.h / 2;
  const by = b.y + b.h / 2;
  const x1 = a.x + a.w;
  const x2 = b.x;
  if (gapY === null && x2 >= x1) {
    const dx = Math.max(20, (x2 - x1) / 2);
    return `M ${x1} ${ay} C ${x1 + dx} ${ay}, ${x2 - dx} ${by}, ${x2} ${by}`;
  }
  const y = gapY ?? Math.min(a.y, b.y) - BAND_GAP / 4;
  return `M ${x1} ${ay} H ${x1 + ELBOW} V ${y} H ${x2 - ELBOW} V ${by} H ${x2}`;
}

export function BeadGroupGraph({
  title,
  beads,
  selectedId,
  attentionSeverity,
  noteOf,
  onSelect,
}: BeadGroupGraphProps) {
  const layout = useMemo(() => layoutGroup(beads), [beads]);
  const byId = useMemo(() => new Map(beads.map((b) => [b.id, b])), [beads]);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const boxRefs = useRef(new Map<string, HTMLElement>());
  const bandRefs = useRef(new Map<number, HTMLElement>());
  const [width, setWidth] = useState(0);
  const [points, setPoints] = useState<Map<string, Point>>(new Map());
  const [bandBox, setBandBox] = useState<Map<number, { top: number; bottom: number }>>(new Map());
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // The graph uses the page width: columns wrap into bands top→bottom
  // instead of scrolling sideways (a workflow chain runs 30+ columns).
  const perBand = columnsPerBand(width);
  const bands = useMemo(() => {
    const out: string[][][] = [];
    const step = Number.isFinite(perBand) ? perBand : layout.layers.length || 1;
    for (let i = 0; i < layout.layers.length; i += step) {
      out.push(layout.layers.slice(i, i + step));
    }
    return out;
  }, [layout.layers, perBand]);
  const bandOf = useMemo(() => {
    const map = new Map<string, number>();
    bands.forEach((band, index) => {
      for (const layer of band) for (const id of layer) map.set(id, index);
    });
    return map;
  }, [bands]);

  const measure = useCallback(() => {
    const outer = outerRef.current;
    if (outer) setWidth(outer.clientWidth);
    const container = containerRef.current;
    if (!container) return;
    const origin = container.getBoundingClientRect();
    const next = new Map<string, Point>();
    for (const [id, el] of boxRefs.current) {
      const r = el.getBoundingClientRect();
      next.set(id, { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });
    }
    const nextBands = new Map<number, { top: number; bottom: number }>();
    for (const [index, el] of bandRefs.current) {
      const r = el.getBoundingClientRect();
      nextBands.set(index, { top: r.top - origin.top, bottom: r.bottom - origin.top });
    }
    setPoints(next);
    setBandBox(nextBands);
    setSize({ w: container.scrollWidth, h: container.scrollHeight });
  }, []);

  useLayoutEffect(() => {
    measure();
    const outer = outerRef.current;
    const container = containerRef.current;
    if (!container || !outer || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(outer);
    observer.observe(container);
    return () => observer.disconnect();
  }, [measure, bands]);

  const gapFor = useCallback(
    (edge: GroupEdge): number | null => {
      const fromBand = bandOf.get(edge.from) ?? 0;
      const toBand = bandOf.get(edge.to) ?? 0;
      const a = points.get(edge.from);
      const b = points.get(edge.to);
      if (!a || !b) return null;
      if (toBand > fromBand) {
        const box = bandBox.get(fromBand);
        return box ? box.bottom + BAND_GAP / 2 : null;
      }
      if (toBand < fromBand || b.x < a.x + a.w) {
        const box = bandBox.get(fromBand);
        return box ? box.top - BAND_GAP / 4 : null;
      }
      return null;
    },
    [bandBox, bandOf, points],
  );

  const neighbourEdges = useMemo(() => {
    if (hoveredId === null) return null;
    return layout.edges.filter((e) => e.from === hoveredId || e.to === hoveredId);
  }, [hoveredId, layout.edges]);
  const neighbourIds = useMemo(() => {
    if (neighbourEdges === null) return null;
    const ids = new Set<string>([hoveredId ?? '']);
    for (const e of neighbourEdges) {
      ids.add(e.from);
      ids.add(e.to);
    }
    return ids;
  }, [hoveredId, neighbourEdges]);

  const hovered = hoveredId === null ? null : (byId.get(hoveredId) ?? null);
  const hoveredPoint = hoveredId === null ? undefined : points.get(hoveredId);
  const reactId = useId();
  const markerId = `bead-arrow-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <div ref={outerRef} className="mt-3 mb-2">
      <p className="flex flex-wrap gap-x-4 gap-y-1 mb-3 text-label text-fg-faint">
        <span>{BEADS.graphLegendInProgress}</span>
        <span>{BEADS.graphLegendOpen}</span>
        <span>{BEADS.graphLegendBlocked}</span>
        <span>{BEADS.graphLegendClosed}</span>
        <span>{BEADS.graphLegendBlocks}</span>
        <span>{BEADS.graphLegendTracks}</span>
      </p>
      <div
        ref={containerRef}
        role="group"
        aria-label={BEADS.graphAria(title)}
        className="relative flex flex-col gap-y-12 px-4 pt-4 pb-2"
        onMouseLeave={() => setHoveredId(null)}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 text-fg-muted"
          width={size.w}
          height={size.h}
        >
          <defs>
            <marker
              id={markerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
            </marker>
          </defs>
          {layout.edges.map((edge) => (
            <EdgeLine
              key={`${edge.from}->${edge.to}:${edge.kind}`}
              edge={edge}
              points={points}
              gapY={gapFor(edge)}
              markerId={markerId}
              emphasis={
                neighbourEdges === null ? 'normal' : neighbourEdges.includes(edge) ? 'on' : 'off'
              }
            />
          ))}
        </svg>
        {bands.map((band, bandIndex) => (
          <div
            key={bandIndex}
            ref={(el) => {
              if (el) bandRefs.current.set(bandIndex, el);
              else bandRefs.current.delete(bandIndex);
            }}
            className="flex items-start gap-x-12"
          >
            {band.map((layer, column) => (
              <ul key={column} className="relative z-10 flex w-52 shrink-0 flex-col gap-3">
                {layer.map((id) => {
                  const bead = byId.get(id);
                  if (!bead) return null;
                  const severity = attentionSeverity?.(id) ?? null;
                  const note = noteOf?.(id) ?? null;
                  const dimmed = neighbourIds !== null && !neighbourIds.has(id);
                  return (
                    <GraphBox
                      key={id}
                      bead={bead}
                      selected={id === selectedId}
                      hovered={id === hoveredId}
                      dimmed={dimmed}
                      severity={severity}
                      note={note}
                      boxRef={(el) => {
                        if (el) boxRefs.current.set(id, el);
                        else boxRefs.current.delete(id);
                      }}
                      onHover={setHoveredId}
                      onSelect={onSelect}
                    />
                  );
                })}
              </ul>
            ))}
          </div>
        ))}
        {hovered && hoveredPoint && (
          <HoverCard
            bead={hovered}
            point={hoveredPoint}
            maxLeft={Math.max(0, size.w - HOVER_CARD_W)}
            edges={neighbourEdges ?? []}
            byId={byId}
          />
        )}
      </div>
    </div>
  );
}

function EdgeLine({
  edge,
  points,
  gapY,
  markerId,
  emphasis,
}: {
  edge: GroupEdge;
  points: Map<string, Point>;
  gapY: number | null;
  markerId: string;
  emphasis: 'normal' | 'on' | 'off';
}) {
  const a = points.get(edge.from);
  const b = points.get(edge.to);
  if (!a || !b) return null;
  const solid = isBlockingKind(edge.kind);
  const baseOpacity = solid ? 0.75 : 0.18;
  const opacity = emphasis === 'on' ? 1 : emphasis === 'off' ? 0.08 : baseOpacity;
  return (
    <path
      d={edgePath(a, b, gapY)}
      fill="none"
      stroke="currentColor"
      strokeWidth={emphasis === 'on' ? 2.5 : 1.2}
      strokeDasharray={solid ? undefined : '4 4'}
      opacity={opacity}
      markerEnd={`url(#${markerId})`}
      data-edge-kind={edge.kind}
      data-edge={`${edge.from}->${edge.to}`}
    />
  );
}

function GraphBox({
  bead,
  selected,
  hovered,
  dimmed,
  severity,
  note,
  boxRef,
  onHover,
  onSelect,
}: {
  bead: SupervisorBead;
  selected: boolean;
  hovered: boolean;
  dimmed: boolean;
  severity: BadgeSeverity | null;
  note: string | null;
  boxRef: (el: HTMLElement | null) => void;
  onHover: (id: string | null) => void;
  onSelect: (bead: SupervisorBead) => void;
}) {
  const { className: attentionClassName = '', ...attentionProps } =
    attentionListItemProps(severity);
  const filled = bead.status === 'in_progress';
  return (
    <li
      ref={boxRef}
      {...attentionProps}
      className={`rounded-sm transition-opacity duration-150 ease-out-quart ${
        dimmed ? 'opacity-30' : ''
      } ${attentionClassName}`}
      data-bead-status={bead.status}
    >
      <button
        type="button"
        onClick={() => onSelect(bead)}
        onMouseEnter={() => onHover(bead.id)}
        onFocus={() => onHover(bead.id)}
        aria-pressed={selected}
        title={BEADS.selectTitle(bead.id)}
        className={`block w-full rounded-sm border px-3 py-2 text-left focus-mark ${boxTone(
          bead.status,
        )} ${selected || hovered ? 'ring-2 ring-fg-muted ring-offset-2 ring-offset-paper' : ''}`}
      >
        <span className="flex items-baseline gap-1.5 text-label tnum">
          <span aria-hidden="true">{statusGlyph(bead.status)}</span>
          <span className="font-medium">{bead.id}</span>
        </span>
        <span className="mt-0.5 block whitespace-normal break-words text-body leading-snug">
          {bead.title}
        </span>
        <span className={`mt-1 block text-label ${filled ? 'text-paper/80' : 'text-fg-faint'}`}>
          {bead.issue_type} · {beadStatusLabel(bead.status)}
        </span>
        {note !== null && note.length > 0 && (
          <span
            className={`mt-0.5 block whitespace-normal break-words text-label ${
              filled ? 'text-paper/80' : 'text-fg-faint'
            }`}
          >
            {note}
          </span>
        )}
      </button>
    </li>
  );
}

/** Hover card lists at most this many links per side (a root can have 50+). */
const HOVER_LIST_MAX = 8;
/** Hover card width (px) — w-80. */
const HOVER_CARD_W = 320;

function HoverCard({
  bead,
  point,
  maxLeft,
  edges,
  byId,
}: {
  bead: SupervisorBead;
  point: Point;
  maxLeft: number;
  edges: readonly GroupEdge[];
  byId: Map<string, SupervisorBead>;
}) {
  const up = edges.filter((e) => e.to === bead.id);
  const down = edges.filter((e) => e.from === bead.id);
  const shownUp = up.slice(0, HOVER_LIST_MAX);
  const shownDown = down.slice(0, HOVER_LIST_MAX);
  const line = (id: string, kind: string) => {
    const other = byId.get(id);
    return `${depKindLabel(kind)}(${kind}) · ${id}${other ? ` ${other.title}` : ''}`;
  };
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 w-80 rounded-sm border border-rule bg-paper px-3 py-2 text-label text-fg shadow-lg"
      style={{ left: Math.min(point.x, maxLeft), top: point.y + point.h + 6 }}
    >
      <p className="text-body font-medium whitespace-normal break-words">
        {bead.id} · {bead.title}
      </p>
      <p className="mt-1 text-fg-muted">
        {bead.issue_type} · {beadStatusLabel(bead.status)}
        {bead.assignee ? ` · ${BEADS.assignee} ${bead.assignee}` : ''}
      </p>
      {up.length > 0 && (
        <div className="mt-1">
          <p className="text-fg-faint">{BEADS.graphHoverUp}</p>
          <ul>
            {shownUp.map((e) => (
              <li key={`u-${e.from}-${e.kind}`} className="whitespace-normal break-words">
                {line(e.from, e.kind)}
              </li>
            ))}
            {up.length > shownUp.length && (
              <li className="text-fg-faint">{BEADS.more(up.length - shownUp.length)}</li>
            )}
          </ul>
        </div>
      )}
      {down.length > 0 && (
        <div className="mt-1">
          <p className="text-fg-faint">{BEADS.graphHoverDown}</p>
          <ul>
            {shownDown.map((e) => (
              <li key={`d-${e.to}-${e.kind}`} className="whitespace-normal break-words">
                {line(e.to, e.kind)}
              </li>
            ))}
            {down.length > shownDown.length && (
              <li className="text-fg-faint">{BEADS.more(down.length - shownDown.length)}</li>
            )}
          </ul>
        </div>
      )}
      <p className="mt-1 text-fg-faint">{BEADS.graphHoverOpen}</p>
    </div>
  );
}
