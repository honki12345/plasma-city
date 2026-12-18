import { describe, expect, it } from 'vitest';
import { beadPrefixOf, mailCardIds, splitMailLinks } from './mailLinks';

describe('splitMailLinks', () => {
  it('finds web addresses and same-city card numbers, leaving punctuation outside', () => {
    const text =
      '- PR: https://github.com/calabii/stretta-web/pull/681 (head b16e47ae, 대상 main)\n승인: ca-vdwz, 묶음 ca-wuy.1 메일 ca-wisp-ed77y.';
    const parts = splitMailLinks(text, 'ca');
    expect(parts.filter((p) => p.kind === 'url').map((p) => p.text)).toEqual([
      'https://github.com/calabii/stretta-web/pull/681',
    ]);
    expect(parts.filter((p) => p.kind === 'bead').map((p) => p.text)).toEqual([
      'ca-vdwz',
      'ca-wuy.1',
      'ca-wisp-ed77y',
    ]);
    expect(parts.map((p) => p.text).join('')).toBe(text);
  });

  it('keeps balanced parentheses but drops a wrapping one', () => {
    expect(splitMailLinks('(https://x.dev/a)', null)[1]).toEqual({
      kind: 'url',
      text: 'https://x.dev/a',
      href: 'https://x.dev/a',
    });
    expect(splitMailLinks('https://en.wikipedia.org/wiki/Foo_(bar).', null)[0]).toMatchObject({
      text: 'https://en.wikipedia.org/wiki/Foo_(bar)',
    });
  });

  it('does not take words, paths, or other prefixes for card numbers', () => {
    const parts = splitMailLinks('re-test /tmp/vf/ca-mn1u-result.md gc-abcd ca-vdwz-x', 'ca');
    expect(parts).toEqual([
      { kind: 'text', text: 're-test /tmp/vf/ca-mn1u-result.md gc-abcd ca-vdwz-x' },
    ]);
  });

  it('reads the card prefix from the mail id', () => {
    expect(beadPrefixOf('ca-wisp-ed77y')).toBe('ca');
    expect(beadPrefixOf('nohyphen')).toBeNull();
  });
});

describe('mailCardIds', () => {
  it('lists card ids subject first, once each, without the mail itself', () => {
    expect(
      mailCardIds({
        id: 'ca-wisp-ed77y',
        subject: '핫픽스승인: ca-vdwz 굵게',
        body: '카드 ca-kb3h · 다시 ca-vdwz · 이 메일 ca-wisp-ed77y',
      }),
    ).toEqual(['ca-vdwz', 'ca-kb3h']);
  });

  it('finds nothing in a mail without card ids', () => {
    expect(mailCardIds({ id: 'ca-wisp-1', subject: '안녕', body: '본문' })).toEqual([]);
  });
});
