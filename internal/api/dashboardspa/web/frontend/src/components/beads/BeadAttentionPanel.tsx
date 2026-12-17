import { Link } from 'react-router-dom';
import type { AttentionItem } from '../../attention/compose';
import { Button } from '../Button';
import { StatusBadge, type StatusTone } from '../StatusBadge';
import { BEADS } from '../../lib/ko/beads';
import { ATTENTION } from '../../lib/ko/attention';

// plasmacity-dashboard-2j8e.3: the /beads "Needs you" section — the on-page
// counterpart of the Beads nav badge. It renders the badge-counting attention
// items (attention + watch tiers, the same `summary.attention + summary.watch`
// the nav indicator shows), so the page count and the nav badge cannot
// disagree, and gives each item a path to act: Open the escalation / decision /
// ready-unclaimed bead to act on it. The operator does not claim beads — a bead
// assignee must be a concrete session, never the human operator
// (plasmacity-dashboard-2j8e.8) — so there is no inline Claim affordance.

interface BeadAttentionPanelProps {
  /** The beads-domain attention items from the composed model (any severity). */
  items: readonly AttentionItem[];
  onOpen: (beadId: string) => void;
}

/** Extract the `bead` query param from an attention item's `/beads?bead=…` href. */
export function beadIdFromHref(href: string | undefined): string | null {
  if (href === undefined) return null;
  const queryStart = href.indexOf('?');
  if (queryStart < 0) return null;
  const beadId = new URLSearchParams(href.slice(queryStart + 1)).get('bead');
  return beadId !== null && beadId.length > 0 ? beadId : null;
}

export function BeadAttentionPanel({ items, onOpen }: BeadAttentionPanelProps) {
  // The nav badge counts attention + watch; mirror that exactly so the counts agree.
  // Approvals, then decisions, on top (item.rank); the rest keep their order.
  const counted = items
    .filter((item) => item.severity === 'attention' || item.severity === 'watch')
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rankOf(a.item) - rankOf(b.item) || a.index - b.index)
    .map(({ item }) => item);
  if (counted.length === 0) return null;

  return (
    <section aria-labelledby="beads-attention-title" className="mb-8 space-y-3">
      <h2 id="beads-attention-title" className="text-label uppercase tracking-wider text-fg-muted">
        {BEADS.needsYou} <span className="tnum text-fg">({counted.length})</span>
      </h2>
      <ul className="space-y-2">
        {counted.map((item) => {
          const beadId = beadIdFromHref(item.href);
          return (
            <li
              key={item.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
            >
              <div className="min-w-0 space-y-0.5">
                <StatusBadge
                  tone={attentionTone(item)}
                  label={item.title}
                  {...(isLongWait(item) ? { title: ATTENTION.waitLong } : {})}
                />
                {item.summary !== undefined && (
                  <p className="text-body text-fg-muted">{item.summary}</p>
                )}
              </div>
              {(beadId !== null || item.mailHref !== undefined) && (
                <div className="flex items-center gap-2">
                  {item.mailHref !== undefined && (
                    <Link
                      to={item.mailHref}
                      className="text-label text-fg-muted hover:text-fg underline underline-offset-2 focus-mark"
                    >
                      {ATTENTION.waitOpenMail}
                    </Link>
                  )}
                  {beadId !== null && (
                    <Button type="button" size="sm" tone="quiet" onClick={() => onOpen(beadId)}>
                      {BEADS.open}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const UNRANKED = 100;

function rankOf(item: AttentionItem): number {
  return item.rank ?? UNRANKED;
}

// A wait past its window: plum ◆ (never the red stuck mark — red/green-safe).
function isLongWait(item: AttentionItem): boolean {
  return item.waiting === true && item.severity === 'attention';
}

/** Badge tone for a "needs you" row: stuck ■, long wait ◆, otherwise ▲. */
export function attentionTone(item: AttentionItem): StatusTone {
  if (item.severity !== 'attention') return 'warn';
  return isLongWait(item) ? 'late' : 'stuck';
}
