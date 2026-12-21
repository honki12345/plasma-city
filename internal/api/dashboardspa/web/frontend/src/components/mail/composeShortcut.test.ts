import { describe, expect, it } from 'vitest';
import { isTypingTarget } from './composeShortcut';

describe('isTypingTarget (ca-e9jtrp)', () => {
  const input = (type: string) => {
    const el = document.createElement('input');
    el.type = type;
    return el;
  };

  it('treats text boxes, text areas and selects as typing places', () => {
    for (const type of ['text', 'search', 'email', 'number', 'password']) {
      expect(isTypingTarget(input(type))).toBe(true);
    }
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('select'))).toBe(true);
  });

  it('does not treat checkboxes, radios and buttons as typing places', () => {
    for (const type of ['checkbox', 'radio', 'button', 'submit', 'range']) {
      expect(isTypingTarget(input(type))).toBe(false);
    }
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
