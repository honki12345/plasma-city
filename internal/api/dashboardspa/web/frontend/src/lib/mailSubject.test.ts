import { describe, expect, it } from 'vitest';
import { MAIL_FORWARD } from './ko/mail';
import { stripMailSubjectPrefixes } from './mailSubject';

describe('stripMailSubjectPrefixes', () => {
  it('removes every stacked reply/forward prefix', () => {
    expect(stripMailSubjectPrefixes('Re: 전달: Re: [결정] 시안선택: ca-l7x0z 카드 탭')).toBe(
      '[결정] 시안선택: ca-l7x0z 카드 탭',
    );
    expect(stripMailSubjectPrefixes('Fwd: FW : 답장: RE:Hello')).toBe('Hello');
    expect(stripMailSubjectPrefixes('  re:  Hello  ')).toBe('Hello');
  });

  it('leaves subjects without a leading prefix alone', () => {
    expect(stripMailSubjectPrefixes('Release notes')).toBe('Release notes');
    expect(stripMailSubjectPrefixes('[결정] Re: 안쪽은 그대로')).toBe('[결정] Re: 안쪽은 그대로');
  });
});

describe('MAIL_FORWARD.subject', () => {
  it('keeps a single 「전달: 」 in front of the bare subject', () => {
    expect(MAIL_FORWARD.subject('원 제목')).toBe('전달: 원 제목');
    expect(MAIL_FORWARD.subject('전달: 원 제목')).toBe('전달: 원 제목');
    expect(MAIL_FORWARD.subject('Re: 전달: Re: 원 제목')).toBe('전달: 원 제목');
  });
});
