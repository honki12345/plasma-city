import { describe, expect, it } from 'vitest';
import { cleanMailTag, isInvalidMailTagError, isValidMailTag } from './mailTags';

// 서버 규칙(internal/api/mail_thread_attrs.go validMailTag · ca-fbrw6d)과 같은 답을 내야 한다.
describe('mail tag rule', () => {
  it('keeps tags of up to eight characters besides spaces', () => {
    expect(isValidMailTag('배포')).toBe(true);
    expect(isValidMailTag('메일 화면')).toBe(true);
    expect(isValidMailTag('GitHub 웹훅')).toBe(true);
    expect(isValidMailTag('ci-fix')).toBe(true);
    expect(isValidMailTag('가 나 다 라 마 바 사 아')).toBe(true);
  });

  it('drops long tags and tags with other marks', () => {
    expect(isValidMailTag('아주 긴 태그 이름입니다')).toBe(false);
    expect(isValidMailTag('beads 작업 쪼개기')).toBe(false);
    expect(isValidMailTag('진행 탭.대시보드 속도')).toBe(false);
    expect(isValidMailTag('Maybe "루프 표시". I\'ll go w')).toBe(false);
    expect(isValidMailTag('배포!')).toBe(false);
    expect(isValidMailTag('')).toBe(false);
    expect(isValidMailTag('   ')).toBe(false);
  });

  it('strips wrapping marks and folds spaces like the server', () => {
    expect(cleanMailTag('  「#배포」 ')).toBe('배포');
    expect(cleanMailTag('"메일   화면"')).toBe('메일 화면');
    expect(cleanMailTag('(ci)')).toBe('ci');
  });

  it('recognises the server 400 for a tag that breaks the rule', () => {
    expect(
      isInvalidMailTagError(
        'a tag is at most 8 characters besides spaces, using only Korean or English letters, digits, spaces and hyphens',
      ),
    ).toBe(true);
    expect(isInvalidMailTagError('too many tags')).toBe(false);
  });
});
