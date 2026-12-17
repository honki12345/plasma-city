import { RUN_RULES } from '../../lib/ko/runs';
import type { PhasePathItem, PhaseStatus } from '../../workflowRules/runPath';

// A small phase line for a run card in the 진행 list: one dot per phase, in
// order. Finished phases are filled dots joined by a solid line; the phase the
// run is on now is a ring; what is left is hollow dots joined by a dotted line.
// A phase that was skipped is a dashed, faint dot; one that ended in a failed
// verdict is marked 「!」. Phases that went round more than once show 「×n」.
// No red/green: state reads from shape (filled / ring / hollow / line style)
// and the accent colour only marks "now".

const DOT: Record<PhaseStatus, string> = {
  done: 'bg-fg border-fg',
  current: 'bg-surface border-accent ring-2 ring-accent/40',
  failed: 'bg-warn border-warn',
  skipped: 'bg-transparent border-dashed border-fg-faint',
  pending: 'bg-transparent border-fg-faint',
};

/** The line between phase i-1 and i: solid once the run has got that far. */
function lineStyle(prev: PhaseStatus, cur: PhaseStatus): string {
  const reached = prev !== 'pending' && cur !== 'pending';
  return reached ? 'border-t-2 border-solid border-fg' : 'border-t-2 border-dotted border-fg-faint';
}

function tip(p: PhasePathItem): string {
  const parts = [`${p.phase} · ${RUN_RULES.status[p.status]}`];
  if (p.attempt !== null && p.attempt > 1) parts.push(RUN_RULES.attempt(p.attempt));
  if (p.verdict) parts.push(`${RUN_RULES.miniVerdict}: ${p.verdict}`);
  if (p.next) parts.push(`→ ${p.next}`);
  return parts.join(' · ');
}

export function RunMiniFlow({ path, label }: { path: PhasePathItem[]; label: string }) {
  if (path.length === 0) return null;
  const nowItems = path.filter((p) => p.status === 'current');
  const current =
    nowItems.length > 0
      ? {
          ...nowItems[0]!,
          phase: nowItems.map((p) => p.phase).join('·'),
          // 묶음(검증·리뷰)이면 판정을 단계마다: 「검증 전체통과, 리뷰 수정필수」.
          verdict:
            nowItems.length > 1
              ? nowItems
                  .filter((p) => p.verdict)
                  .map((p) => `${p.phase} ${p.verdict}`)
                  .join(', ')
              : nowItems[0]!.verdict,
        }
      : undefined;
  return (
    <div className="mt-3">
      <ol aria-label={RUN_RULES.miniAria(label)} className="flex w-full max-w-3xl items-start">
        {path.map((p, i) => (
          <li
            key={p.phase}
            data-phase={p.phase}
            data-status={p.status}
            aria-current={p.status === 'current' ? 'step' : undefined}
            title={tip(p)}
            className="flex min-w-0 flex-1 flex-col items-center last:flex-none"
          >
            <div className="flex w-full items-center">
              <span
                aria-hidden="true"
                className={`relative grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border-2 ${DOT[p.status]}`}
              >
                {p.status === 'failed' && (
                  <span className="text-[9px] font-bold leading-none text-surface">!</span>
                )}
              </span>
              {i < path.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`mx-0.5 h-0 flex-1 ${lineStyle(p.status, path[i + 1]!.status)}`}
                />
              )}
            </div>
            <span
              className={`mt-1 w-full truncate pr-1 text-left text-label ${
                p.status === 'current'
                  ? 'font-semibold text-accent'
                  : p.status === 'pending' || p.status === 'skipped'
                    ? 'text-fg-faint'
                    : 'text-fg-muted'
              }`}
            >
              {p.phase}
              {p.attempt !== null && p.attempt > 1 ? ` ×${p.attempt}` : ''}
            </span>
          </li>
        ))}
      </ol>
      {current !== undefined && (
        <p className="mt-1 text-label text-fg-muted">
          {RUN_RULES.miniNow(
            current.phase,
            current.verdict,
            current.helper ? RUN_RULES.miniHelper[current.helper] : undefined,
          )}
        </p>
      )}
    </div>
  );
}
