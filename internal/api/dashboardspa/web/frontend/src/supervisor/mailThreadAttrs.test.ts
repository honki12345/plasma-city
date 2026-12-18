import { describe, expect, it } from 'vitest';
import {
  EMPTY_THREAD_ATTRS,
  priorityFromDigit,
  priorityOf,
  tagCounts,
  withThreadAttrs,
} from './mailThreadAttrs';

describe('mail conversation attributes (plasmacity ca-b69dn)', () => {
  it('reads the stored level, empty or unknown as 보통', () => {
    expect(priorityOf(undefined)).toBe('normal');
    expect(priorityOf({ priority: '' })).toBe('normal');
    expect(priorityOf({ priority: 'urgent' })).toBe('urgent');
    expect(priorityOf({ priority: 'asap' })).toBe('normal');
  });

  it('maps the digits 1–4 to the levels top to bottom', () => {
    expect(['1', '2', '3', '4', '5', 'p'].map(priorityFromDigit)).toEqual([
      'urgent',
      'high',
      'normal',
      'low',
      null,
      null,
    ]);
  });

  it('replaces one conversation and keeps the known tag names', () => {
    const one = withThreadAttrs(EMPTY_THREAD_ATTRS, 'thread-1', { tags: ['배포'] });
    const two = withThreadAttrs(one, 'thread-2', { tags: ['배포', '첨부'] });
    expect(two.tags).toEqual(['배포', '첨부']);
    expect(tagCounts(two).get('배포')).toBe(2);
    expect(EMPTY_THREAD_ATTRS.threads).toEqual({});
  });
});
