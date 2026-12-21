import type { ChangeEvent } from 'react';
import { COMMON } from '../lib/ko/common';
import { FRAME } from '../lib/ko/frame';

// A bare typeset search input. Border-b hairline, no box, no card
// (Flat Page Rule). Placeholder reads as instruction, not decoration.
//
// variant="box" (메일함 · ca-nakxbw): 둥근 테두리 칸 + 돋보기로 「검색바」처럼
// 보이게 한다. 다른 목록은 기본(밑줄)을 그대로 쓴다.

interface ListSearchBarProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** Visible row count after filtering, for the typeset count to the right. */
  matchCount?: number;
  /** Total row count before filtering, for context. */
  totalCount?: number;
  ariaLabel?: string;
  /** 'line'(기본): 밑줄만 · 'box': 둥근 테두리 칸과 돋보기가 있는 검색바. */
  variant?: 'line' | 'box';
}

export function ListSearchBar({
  value,
  onChange,
  placeholder = COMMON.search,
  matchCount,
  totalCount,
  ariaLabel = FRAME.searchListLabel,
  variant = 'line',
}: ListSearchBarProps) {
  const showCount =
    value.length > 0 && typeof matchCount === 'number' && typeof totalCount === 'number';
  const count = showCount && (
    <span className="text-label uppercase tracking-wider text-fg-faint tnum">
      {matchCount} / {totalCount}
    </span>
  );

  if (variant === 'box') {
    return (
      <div
        data-variant="box"
        className="flex items-center gap-2 rounded-md border border-rule bg-surface-tint px-3 py-2 transition-colors duration-150 hover:border-fg-faint focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/40"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="h-4 w-4 shrink-0 text-fg-faint"
        >
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="M12.5 12.5 17 17" />
        </svg>
        <input
          type="search"
          value={value}
          onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="min-w-0 flex-1 bg-transparent border-0 text-body text-fg placeholder:text-fg-faint focus:outline-none focus:ring-0 px-0 py-0"
        />
        {count}
      </div>
    );
  }

  return (
    <div className="flex items-baseline gap-3 border-b border-rule pb-1">
      <input
        type="search"
        value={value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="flex-1 bg-transparent border-0 text-body text-fg placeholder:text-fg-faint focus:outline-none focus:ring-0 px-0 py-0.5"
      />
      {count}
    </div>
  );
}
