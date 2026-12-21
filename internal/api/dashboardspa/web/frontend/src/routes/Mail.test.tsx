import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentPanel } from '../components/AgentPanel';
import type { AliasBucket } from '../hooks/aliasPriority';
import { AGENT_PANEL } from '../lib/ko/agents';
import {
  clampMailPanelWidth,
  MAIL_LIST_MIN_WIDTH,
  MAIL_PANEL_MAX_WIDTH,
  MAIL_PANEL_MIN_WIDTH,
} from './Mail';

// plasmacity-dashboard-5gg: Mail agent panel degraded-state footnote.
//
// Three footnote branches exercised here:
//
//   1. No footnote when sessionsUnavailable=false.
//   2. Single-line "Agent list unavailable; …" when sessions fetch failed
//      but the mail-derived alias list still has non-operator entries.
//   3. Broader "Agent list and mail history both unavailable." when the
//      visible buckets collapse to the operator-only entry (both fetches
//      failed, or the mail corpus is genuinely empty).
//
// The bead description called the existing copy misleading in branch 3:
// "showing mail-derived aliases only" reads as if mail-derived aliases
// were present, when in fact they aren't — only the operator was.

afterEach(() => {
  cleanup();
});

function renderPanel(props: Partial<React.ComponentProps<typeof AgentPanel>> = {}) {
  return render(
    <AgentPanel
      buckets={props.buckets ?? [{ tier: 'you', aliases: ['stephanie'] }]}
      loading={props.loading ?? false}
      sessionsUnavailable={props.sessionsUnavailable ?? false}
      value={props.value ?? 'stephanie'}
      onChange={props.onChange ?? (() => {})}
      onReset={props.onReset ?? (() => {})}
      isOperator={props.isOperator ?? true}
    />,
  );
}

describe('AgentPanel — degraded-state footnote', () => {
  it('renders no footnote when sessionsUnavailable=false', () => {
    renderPanel({
      buckets: [
        { tier: 'you', aliases: ['stephanie'] },
        { tier: 'active', aliases: ['mechanic'] },
      ],
      sessionsUnavailable: false,
    });
    // Expand the panel to see the footnote region.
    fireEvent.click(screen.getByRole('button', { name: AGENT_PANEL.toggleCollapsed }));
    expect(screen.queryByText(/불러오지 못했습니다/)).toBeNull();
  });

  it('renders the "mail-derived aliases only" copy when sessionsUnavailable AND non-operator aliases are visible', () => {
    const buckets: AliasBucket[] = [
      { tier: 'you', aliases: ['stephanie'] },
      { tier: 'active', aliases: ['mechanic', 'scix-worker'] },
    ];
    renderPanel({ buckets, sessionsUnavailable: true });
    fireEvent.click(screen.getByRole('button', { name: AGENT_PANEL.toggleCollapsed }));
    expect(screen.getByText(AGENT_PANEL.sessionsUnavailable)).toBeTruthy();
    // The broader copy must NOT appear simultaneously.
    expect(screen.queryByText(AGENT_PANEL.bothUnavailable)).toBeNull();
  });

  it('renders the broader "agent list and mail history both unavailable" copy when only the operator entry is visible', () => {
    // Both fetches failed (or mail corpus genuinely empty): the only
    // bucket is the operator-only 'you' tier.
    const buckets: AliasBucket[] = [{ tier: 'you', aliases: ['stephanie'] }];
    renderPanel({ buckets, sessionsUnavailable: true });
    fireEvent.click(screen.getByRole('button', { name: AGENT_PANEL.toggleCollapsed }));
    expect(screen.getByText(AGENT_PANEL.bothUnavailable)).toBeTruthy();
    // The narrower copy must NOT appear simultaneously — that's the
    // misleading-copy regression the bead flagged.
    expect(screen.queryByText(AGENT_PANEL.sessionsUnavailable)).toBeNull();
  });

  it('does not render any degraded-state footnote while loading=true', () => {
    // While the initial fetch is in flight, the panel shows "Loading
    // aliases" / "Loading more agents" instead of the terminal copy.
    const buckets: AliasBucket[] = [{ tier: 'you', aliases: ['stephanie'] }];
    renderPanel({ buckets, sessionsUnavailable: true, loading: true });
    fireEvent.click(screen.getByRole('button', { name: AGENT_PANEL.toggleCollapsed }));
    expect(screen.queryByText(AGENT_PANEL.sessionsUnavailable)).toBeNull();
    expect(screen.queryByText(AGENT_PANEL.bothUnavailable)).toBeNull();
  });
});

// ca-a8i4rq: the open mail's width stays between its bounds and never squeezes
// the list beside it under MAIL_LIST_MIN_WIDTH.
describe('clampMailPanelWidth', () => {
  it('keeps the width between the narrowest and widest panel', () => {
    expect(clampMailPanelWidth(100, 0)).toBe(MAIL_PANEL_MIN_WIDTH);
    expect(clampMailPanelWidth(5000, 0)).toBe(MAIL_PANEL_MAX_WIDTH);
    expect(clampMailPanelWidth(640.4, 0)).toBe(640);
  });

  it('leaves the list its minimum width in the shared row', () => {
    expect(clampMailPanelWidth(1000, 1400)).toBe(1400 - MAIL_LIST_MIN_WIDTH);
    // A row too narrow for both still gives the panel its narrowest width.
    expect(clampMailPanelWidth(1000, 700)).toBe(MAIL_PANEL_MIN_WIDTH);
  });
});
