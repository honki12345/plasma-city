import type { DashboardSession } from 'gas-city-dashboard-shared';
import { isSessionStreamable } from '../LiveSessionPeek';
import { StructuredLivePeek } from '../StructuredLivePeek';
import { AGENT_DETAIL } from '../../lib/ko/agents';

export function AgentLivePeek({ session }: { session: DashboardSession }) {
  return (
    <section>
      <header className="flex items-baseline justify-between mb-4">
        <h2 className="text-label uppercase tracking-wider text-fg-faint">
          {AGENT_DETAIL.livePeek}
        </h2>
      </header>
      <StructuredLivePeek sessionId={session.id} stream={isSessionStreamable(session)} showBadge />
    </section>
  );
}
