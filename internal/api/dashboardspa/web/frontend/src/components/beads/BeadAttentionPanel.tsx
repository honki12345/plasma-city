import type { AttentionItem } from '../../attention/compose';
import { Button } from '../Button';
import { StatusBadge } from '../StatusBadge';
import { BEADS } from '../../lib/ko/beads';

// plasmacity-dashboard-2j8e.3: the /beads "Needs you" section — the on-page
// counterpart of the Beads nav badge. It renders the badge-counting attention
// items (attention + watch tiers, the same `summary.attention + summary.watch`
// the nav indicator shows), so the page count and the nav badge cannot
// disagree, and gives each item a path to act: Open the escalation / decision /
// ready-unclaimed bead to act on it. The operator does not claim beads — a bead
// assignee must be a concrete session, never the human operator
// (plasmacity-dashboard-2j8e.8) — so there is no inline Claim affordance.
//
// ca-fos90j (훈기님 B안): 한 건을 작은 칸 하나로 만들어 넓은 화면에서는 한 줄에
// 네 칸씩 놓는다(좁은 화면은 3·2·1칸). 「열기」는 칸 오른쪽 위에 붙고, 칸 어디를
// 눌러도 같은 카드가 열린다. 설명은 한 줄로 줄이고(넘치면 「…」) 마우스를 올리면
// 전체 글이 보인다.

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
  const counted = items.filter(
    (item) => item.severity === 'attention' || item.severity === 'watch',
  );
  if (counted.length === 0) return null;

  return (
    <section aria-labelledby="beads-attention-title" className="mb-8 space-y-3">
      <h2 id="beads-attention-title" className="text-label uppercase tracking-wider text-fg-muted">
        {BEADS.needsYou} <span className="tnum text-fg">({counted.length})</span>
      </h2>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {counted.map((item) => {
          const beadId = beadIdFromHref(item.href);
          return (
            <li
              key={item.id}
              data-testid="bead-attention-cell"
              onClick={beadId !== null ? () => onOpen(beadId) : undefined}
              className={`group flex min-w-0 items-start justify-between gap-2 rounded-sm border border-rule px-3 py-2 transition-colors duration-150 ease-out-quart ${
                beadId !== null ? 'cursor-pointer hover:bg-surface-tint' : ''
              }`}
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <StatusBadge
                  tone={item.severity === 'attention' ? 'stuck' : 'warn'}
                  label={item.title}
                />
                {item.summary !== undefined && (
                  <p className="truncate text-body text-fg-muted" title={item.summary}>
                    {item.summary}
                  </p>
                )}
              </div>
              {beadId !== null && (
                <Button
                  type="button"
                  size="sm"
                  tone="quiet"
                  className="-mr-1.5 -mt-0.5 shrink-0 group-hover:text-fg"
                  onClick={(event) => {
                    // 칸 전체 누르기와 겹쳐 두 번 열리지 않게 한다.
                    event.stopPropagation();
                    onOpen(beadId);
                  }}
                >
                  {BEADS.open}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
