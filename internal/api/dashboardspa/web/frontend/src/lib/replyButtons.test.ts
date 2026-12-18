import { describe, expect, it } from 'vitest';
import { parseReplyButtons } from './replyButtons';

describe('parseReplyButtons', () => {
  it('reads the asked choices and quick answers as written (no guessing from the body)', () => {
    const got = parseReplyButtons({
      'reply.buttons': JSON.stringify({
        choices: [
          { label: 'A', note: '8px', reply: 'A', recommended: false },
          { label: 'B', note: '12px', reply: 'B', recommended: true },
        ],
        quick: [{ label: '보류', reply: '보류' }],
      }),
    });
    expect(got).toEqual({
      choices: [
        { label: 'A', note: '8px', reply: 'A', recommended: false },
        { label: 'B', note: '12px', reply: 'B', recommended: true },
      ],
      quick: [{ label: '보류', note: '', reply: '보류', recommended: false }],
    });
  });

  it('falls back to the label as the reply and drops duplicates and blanks', () => {
    const got = parseReplyButtons({
      'reply.buttons': JSON.stringify({
        choices: [
          { label: '핫픽스 승인', recommended: true },
          { label: '핫픽스 승인' },
          { label: ' ' },
          'x',
        ],
        quick: [{ label: '핫픽스 승인' }, { label: '보류', recommended: true }],
      }),
    });
    expect(got?.choices.map((c) => [c.reply, c.recommended])).toEqual([['핫픽스 승인', true]]);
    expect(got?.quick.map((c) => [c.reply, c.recommended])).toEqual([['보류', false]]);
  });

  it('returns null when there is nothing usable (old mail keeps the plain reply box)', () => {
    expect(parseReplyButtons(undefined)).toBeNull();
    expect(parseReplyButtons({})).toBeNull();
    expect(parseReplyButtons({ 'reply.buttons': 'not json' })).toBeNull();
    expect(parseReplyButtons({ 'reply.buttons': '{"choices":[],"quick":[]}' })).toBeNull();
    expect(parseReplyButtons({ 'reply.buttons': '[1,2]' })).toBeNull();
  });
});
