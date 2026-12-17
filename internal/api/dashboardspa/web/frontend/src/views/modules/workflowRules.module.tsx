// Workflow & rules is a core view: it reads only the city's own formulas and
// the rule list their pack exports, so it is meaningful on every city.
// Hidden from the header since packs can provide their own screen as a pack
// tab (formula [metadata] dashboard_tab); the route stays reachable by URL.

import { lazy } from 'react';
import type { FrontendViewDescriptor } from '../types';

export const workflowRulesView: FrontendViewDescriptor = {
  id: 'workflow-rules',
  kind: 'core',
  path: '/workflow-rules',
  nav: null,
  element: lazy(() =>
    import('../../routes/WorkflowRules').then((m) => ({ default: m.WorkflowRulesPage })),
  ),
};
