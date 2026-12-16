// Workflow & rules is a core view: it reads only the city's own formulas and
// the rule list their pack exports, so it is meaningful on every city.

import { lazy } from 'react';
import type { FrontendViewDescriptor } from '../types';

export const workflowRulesView: FrontendViewDescriptor = {
  id: 'workflow-rules',
  kind: 'core',
  path: '/workflow-rules',
  nav: { label: '워크플로·규칙', order: 45 },
  element: lazy(() =>
    import('../../routes/WorkflowRules').then((m) => ({ default: m.WorkflowRulesPage })),
  ),
};
