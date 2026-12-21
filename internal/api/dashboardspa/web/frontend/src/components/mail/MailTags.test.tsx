import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { TagPicker } from './MailTags';
import { MAIL_TAGS } from '../../lib/ko/mail';

// 리뷰 ca-fbrw6d: 태그 고르기 창이 9자 넘는 이름·마침표 든 이름에도 「새 태그 만들기」를
// 내밀어, 누르면 서버 400(영어 문장)이 그대로 떴다. 규칙을 어기면 만들기 대신 규칙 안내를 보인다.

afterEach(cleanup);

function open(query: string) {
  const onToggle = vi.fn();
  const view = render(
    <TagPicker known={['배포']} selected={[]} onToggle={onToggle} onClose={() => {}} />,
  );
  fireEvent.change(view.getByLabelText(MAIL_TAGS.search), { target: { value: query } });
  return { ...view, onToggle };
}

describe('TagPicker new tag rule', () => {
  it('offers to create a name that follows the rule, cleaned like the server', () => {
    const { getByText, queryByText, getByLabelText, onToggle } = open(' 「메일  화면」 ');
    expect(getByText(MAIL_TAGS.create('메일 화면'))).toBeTruthy();
    expect(queryByText(MAIL_TAGS.rule)).toBeNull();
    fireEvent.keyDown(getByLabelText(MAIL_TAGS.search), { key: 'Enter' });
    expect(onToggle).toHaveBeenCalledWith('메일 화면', true);
  });

  it('shows the rule instead of creating a name longer than eight characters', () => {
    const { queryByText, getByText, getByLabelText, onToggle } = open('아주 긴 태그 이름입니다');
    expect(queryByText(MAIL_TAGS.create('아주 긴 태그 이름입니다'))).toBeNull();
    expect(getByText(MAIL_TAGS.rule)).toBeTruthy();
    fireEvent.keyDown(getByLabelText(MAIL_TAGS.search), { key: 'Enter' });
    expect(onToggle).not.toHaveBeenCalled();
  });

  it.each(['가 나 다 라 마 바 사 아 자', '###'])('rejects the full input %s without truncation', (query) => {
    const { getByLabelText, getByText, queryByRole, onToggle } = open(query);
    const input = getByLabelText(MAIL_TAGS.search);
    // fireEvent.change bypasses the browser's native maxlength enforcement.
    expect(input.hasAttribute('maxlength')).toBe(false);
    expect(getByText(MAIL_TAGS.rule)).toBeTruthy();
    expect(queryByRole('option')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('shows the rule for a name with a period', () => {
    const { queryByText, getByText } = open('진행 탭.속도');
    expect(queryByText(MAIL_TAGS.create('진행 탭.속도'))).toBeNull();
    expect(getByText(MAIL_TAGS.rule)).toBeTruthy();
  });
});
