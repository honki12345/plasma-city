import { describe, expect, it } from 'vitest';
import {
  compareMailKindThenNewest,
  isClosingMail,
  mailKindRank,
  mailSubjectKind,
} from './mailKind';

describe('mailSubjectKind', () => {
  it('reads the leading [머리말], skipping Re:/답장: and a leading emoji', () => {
    expect(mailSubjectKind('[결정] 시안선택: ca-q7a44b 순서')).toBe('결정');
    expect(mailSubjectKind('Re: [결정] 시안선택')).toBe('결정');
    expect(mailSubjectKind('답장: Re: [조사 결과] 원인')).toBe('조사 결과');
    expect(mailSubjectKind('📌 [완료] 보고')).toBe('완료');
    expect(mailSubjectKind('그냥 메일 [결정]')).toBeNull();
    expect(mailSubjectKind('')).toBeNull();
  });
});

describe('mailKindRank', () => {
  it('ranks 결정·판단 요청 → 질문 → 문제 발견 → 조사 결과 → 그 밖 → 완료', () => {
    const subjects = [
      '[완료] a',
      '[알림] b',
      '머리말 없음',
      '[조사 결과] c',
      '[문제 발견] d',
      '[질문] e',
      '[판단 요청] f',
      '[결정] g',
    ];
    expect(subjects.map(mailKindRank)).toEqual([5, 4, 4, 3, 2, 1, 0, 0]);
  });
});

describe('compareMailKindThenNewest', () => {
  it('sorts by kind first, newest first within a kind', () => {
    const rows = [
      { subject: '[완료] new', created_at: '2026-12-21T10:00:00Z' },
      { subject: '[결정] old', created_at: '2026-12-21T08:00:00Z' },
      { subject: '[결정] new', created_at: '2026-12-21T09:00:00Z' },
      { subject: '[진행 중] x', created_at: '2026-12-21T09:30:00Z' },
    ];
    expect([...rows].sort(compareMailKindThenNewest).map((r) => r.subject)).toEqual([
      '[결정] new',
      '[결정] old',
      '[진행 중] x',
      '[완료] new',
    ]);
  });
});

describe('isClosingMail', () => {
  it('is true for [완료]·[닫음] only, Re:·emoji included (ca-9tahz5)', () => {
    expect(isClosingMail('[완료] 보고')).toBe(true);
    expect(isClosingMail('[닫음] ca-x2k1 중복 요청')).toBe(true);
    expect(isClosingMail('Re: [완료] 보고')).toBe(true);
    expect(isClosingMail('📌 [완료] 보고')).toBe(true);
    expect(isClosingMail('[조사 결과] 원인')).toBe(false);
    expect(isClosingMail('[알림] 공지')).toBe(false);
    expect(isClosingMail('완료 보고')).toBe(false);
  });
});
