import { NAV } from '../lib/ko/common';
import type { AttentionDomain } from './compose';

const DOMAIN_LABELS: Record<AttentionDomain, string> = {
  agents: NAV.agents,
  beads: NAV.beads,
  runs: NAV.runs,
  mail: NAV.mail,
  activity: NAV.activity,
  health: NAV.health,
};

const DOMAIN_HREFS: Record<AttentionDomain, string> = {
  agents: '/agents',
  beads: '/beads',
  runs: '/runs',
  mail: '/mail',
  activity: '/activity',
  health: '/health',
};

export function attentionDomainLabel(domain: AttentionDomain): string {
  return DOMAIN_LABELS[domain];
}

export function attentionDomainHref(domain: AttentionDomain): string {
  return DOMAIN_HREFS[domain];
}
