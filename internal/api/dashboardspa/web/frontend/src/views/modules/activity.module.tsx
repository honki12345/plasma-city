import { lazy } from 'react';
import { NAV } from '../../lib/ko/common';
import type { FrontendViewDescriptor } from '../types.js';

export const activityView: FrontendViewDescriptor = {
  id: 'activity',
  kind: 'core',
  path: '/activity',
  nav: { label: NAV.activity, order: 55 },
  element: lazy(() => import('../../routes/Activity').then((m) => ({ default: m.ActivityPage }))),
};
