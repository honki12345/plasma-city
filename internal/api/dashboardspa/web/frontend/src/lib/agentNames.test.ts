import { describe, expect, it } from 'vitest';
import {
  buildAgentNameBook,
  isUnknownSessionIdentity,
  resolveMailParty,
  stripPackPrefix,
} from './agentNames';

// What GET /agents and GET /sessions?state=all return for a city running the
// inbox pack.
const AGENTS = [
  { name: 'inbox.mayor', pack: 'inbox' },
  { name: 'inbox.merger', pack: 'inbox' },
  { name: 'inbox.reviewer-1', pool: 'inbox.reviewer', pack: 'inbox' },
  { name: 'inbox.reviewer-2', pool: 'inbox.reviewer', pack: 'inbox' },
  { name: 'inbox.impl-1', pool: 'inbox.impl', pack: 'inbox' },
  { name: 'inbox.verifier-1', pool: 'inbox.verifier', pack: 'inbox' },
  { name: 'core.control-dispatcher', pack: 'core' },
  { name: 'stretta-web/core.control-dispatcher', pack: 'core' },
  { name: 'mechanic' },
];
const SESSIONS = [
  {
    id: 'ca-wisp-69n',
    template: 'inbox.mayor',
    alias: 'inbox.mayor',
    session_name: 'inbox__mayor',
  },
  {
    id: 'ca-wisp-6ild0',
    template: 'inbox.reviewer',
    session_name: 'inbox__reviewer-ca-wisp-6ild0',
  },
  { id: 'ca-wisp-old11', template: 'gone.agent', session_name: 'gone__agent-ca-wisp-old11' },
];
const BOOK = buildAgentNameBook(AGENTS, SESSIONS);

describe('stripPackPrefix', () => {
  it('drops the pack prefix only', () => {
    expect(stripPackPrefix('inbox.reviewer', 'inbox')).toBe('reviewer');
    expect(stripPackPrefix('stretta-web/core.control-dispatcher', 'core')).toBe(
      'stretta-web/control-dispatcher',
    );
    expect(stripPackPrefix('inbox.reviewer', undefined)).toBe('inbox.reviewer');
    expect(stripPackPrefix('other.reviewer', 'inbox')).toBe('other.reviewer');
  });
});

describe('resolveMailParty', () => {
  it('shows an agent template without its pack prefix, the full name on hover', () => {
    expect(resolveMailParty('inbox.reviewer', BOOK)).toEqual({
      label: 'reviewer',
      title: 'inbox.reviewer',
    });
    expect(resolveMailParty('inbox.mayor', BOOK).label).toBe('mayor');
    expect(resolveMailParty('inbox.merger', BOOK).label).toBe('merger');
  });
  it('names a pool member by its template', () => {
    expect(resolveMailParty('inbox.reviewer-2', BOOK)).toEqual({
      label: 'reviewer',
      title: 'inbox.reviewer (inbox.reviewer-2)',
    });
    expect(resolveMailParty('inbox.impl-4', BOOK).label).toBe('impl');
  });
  it('names a pool session by its bead id through the session template', () => {
    expect(resolveMailParty('ca-wisp-6ild0', BOOK)).toEqual({
      label: 'reviewer',
      title: 'inbox.reviewer (ca-wisp-6ild0)',
    });
  });
  it('names a runtime session name, even one no longer listed', () => {
    expect(resolveMailParty('inbox__reviewer-ca-wisp-6ild0', BOOK).label).toBe('reviewer');
    expect(resolveMailParty('inbox__impl-ca-wisp-ut53b', BOOK)).toEqual({
      label: 'impl',
      title: 'inbox.impl (inbox__impl-ca-wisp-ut53b)',
    });
  });
  it('shows the operator as 나 and automatic runs as controller', () => {
    expect(resolveMailParty('human', BOOK)).toEqual({ label: '나', title: 'human' });
    expect(resolveMailParty('controller', BOOK)).toEqual({
      label: 'controller',
      title: '도시 관리 프로그램(원래 있는 자동 점검) — AI 담당이 아님',
    });
  });
  it('leaves everything else as it was', () => {
    expect(resolveMailParty('mayor', BOOK)).toEqual({ label: 'mayor', title: null });
    expect(resolveMailParty('mechanic', BOOK)).toEqual({ label: 'mechanic', title: null });
    expect(resolveMailParty('ca-wisp-old11', BOOK).label).toBe('ca-wisp-old11');
    expect(resolveMailParty('pc-start-warmup', BOOK).label).toBe('pc-start-warmup');
    expect(resolveMailParty('plasmacity/polecat-2', BOOK)).toEqual({
      label: 'plasmacity · polecat-2',
      title: 'plasmacity/polecat-2',
    });
  });
  it('falls back to the internal identity with an empty book', () => {
    expect(resolveMailParty('inbox.reviewer', new Map())).toEqual({
      label: 'inbox.reviewer',
      title: null,
    });
  });
});

describe('isUnknownSessionIdentity', () => {
  it('flags a session id the book has not seen', () => {
    expect(isUnknownSessionIdentity('ca-wisp-new01', BOOK)).toBe(true);
    expect(isUnknownSessionIdentity('ca-wisp-6ild0', BOOK)).toBe(false);
    expect(isUnknownSessionIdentity('inbox__reviewer-ca-wisp-new02', BOOK)).toBe(false);
    expect(isUnknownSessionIdentity('inbox.reviewer', BOOK)).toBe(false);
  });
});
