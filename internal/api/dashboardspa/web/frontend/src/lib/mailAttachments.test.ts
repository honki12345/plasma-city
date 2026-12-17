import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setActiveCity } from '../api/cityBase';
import { bodyWithAttachments, splitAttachments, type MailAttachment } from './mailAttachments';
import { clearMailDraft, loadMailDraft, saveMailDraft } from './mailDrafts';

const att = (name: string): MailAttachment => ({
  path: `/Users/hoon/cities/calabii/.pc/mail-attachments/${name}`,
  name,
  url: `/api/city/test-city/mail-attachments/file?name=${name}`,
  label: name,
});

describe('mail attachments in the body', () => {
  beforeEach(() => setActiveCity('test-city'));

  it('appends one 첨부 line per image and reads them back as images', () => {
    const body = bodyWithAttachments('화면 보세요  \n', [att('a.png'), att('b.jpg')]);
    expect(body).toBe(
      '화면 보세요\n\n첨부: /Users/hoon/cities/calabii/.pc/mail-attachments/a.png\n첨부: /Users/hoon/cities/calabii/.pc/mail-attachments/b.jpg',
    );
    const { text, images } = splitAttachments(body);
    expect(text).toBe('화면 보세요');
    expect(images.map((i) => i.url)).toEqual([
      '/api/city/test-city/mail-attachments/file?name=a.png',
      '/api/city/test-city/mail-attachments/file?name=b.jpg',
    ]);
  });

  it('leaves 첨부 lines that are not dashboard attachments as text', () => {
    const { text, images } = splitAttachments('첨부: /tmp/other.png\n본문');
    expect(images).toEqual([]);
    expect(text).toBe('첨부: /tmp/other.png\n본문');
  });

  it('keeps the body unchanged with no attachments', () => {
    expect(bodyWithAttachments('그대로', [])).toBe('그대로');
  });
});

describe('mail drafts', () => {
  beforeEach(() => {
    setActiveCity('test-city');
    window.localStorage.clear();
  });
  afterEach(() => window.localStorage.clear());

  it('saves, loads and clears a draft per key and city', () => {
    saveMailDraft('reply:m1', { body: '쓰던 답장', attachments: [att('a.png')] });
    expect(loadMailDraft('reply:m1')?.body).toBe('쓰던 답장');
    expect(loadMailDraft('reply:m1')?.attachments?.[0]?.name).toBe('a.png');
    expect(loadMailDraft('reply:m2')).toBeNull();

    setActiveCity('other-city');
    expect(loadMailDraft('reply:m1')).toBeNull();
    setActiveCity('test-city');

    clearMailDraft('reply:m1');
    expect(loadMailDraft('reply:m1')).toBeNull();
  });

  it('removes the draft when everything was erased', () => {
    saveMailDraft('compose', { subject: '제목', body: '' });
    expect(loadMailDraft('compose')).not.toBeNull();
    saveMailDraft('compose', { subject: '', body: '  ', to: '', attachments: [] });
    expect(loadMailDraft('compose')).toBeNull();
  });
});
