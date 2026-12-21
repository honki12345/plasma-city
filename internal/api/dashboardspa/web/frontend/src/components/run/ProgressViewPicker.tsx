import { RUNS } from '../../lib/ko/runs';
import type { ProgressView } from '../../runs/progressViews';

// The progress screen's view picker (ca-r5naib): 「지금 진행」 (the run map)
// followed by one button per pack view placed in the progress screen. A
// row of pressed/unpressed buttons — the chosen one carries the rule and the
// full-strength text, the rest read quiet.

export function ProgressViewPicker({
  views,
  selected,
  onSelect,
}: {
  views: ReadonlyArray<ProgressView>;
  /** The chosen view key; null is 「지금 진행」. */
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const items: ReadonlyArray<{ key: string | null; label: string }> = [
    { key: null, label: RUNS.viewNow },
    ...views.map((v) => ({ key: v.key, label: v.label })),
  ];
  return (
    <div role="group" aria-label={RUNS.viewPicker} className="-mt-6 mb-6 flex flex-wrap gap-2">
      {items.map((item) => {
        const pressed = item.key === selected;
        return (
          <button
            key={item.key ?? ''}
            type="button"
            aria-pressed={pressed}
            onClick={() => onSelect(item.key)}
            className={`rounded-sm border px-3 py-1 text-body transition-colors duration-150 ease-out-quart focus-mark ${
              pressed
                ? 'border-fg text-fg font-semibold'
                : 'border-rule text-fg-muted hover:text-fg hover:bg-surface-tint'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
