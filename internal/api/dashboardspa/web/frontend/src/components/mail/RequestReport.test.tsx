import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MAIL_REPORT } from '../../lib/ko/mail';
import type { ReportSection, RequestReport as Report } from '../../lib/requestReport';
import { RequestReport } from './RequestReport';

afterEach(cleanup);

function section(name: string, paragraphs: string[], extra: Partial<ReportSection> = {}): ReportSection {
  return { name, paragraphs, choices: [], images: [], ...extra };
}

function report(sections: ReportSection[]): Report {
  return {
    requestId: 'ca-req',
    title: '요청 보고서 화면 고칠 점',
    versions: [{ v: 1, at: '2026-12-21T08:00:00Z', by: 'inbox.planner', change: '', sections }],
    derived: false,
  };
}

function renderReport(r: Report, question = '') {
  // 카드 번호 링크를 쓰지 않으니(beadPrefix null) 라우터 없이 그린다.
  return render(
    <RequestReport
      report={r}
      question={question}
      answerSlot={<textarea aria-label="답장 본문" />}
      mail={<ol aria-label="메일 목록" />}
    />,
  );
}

// 2026-12-21 훈기님 · ca-01zasd: 핵심 맨 위 · 원문 접기 · 메일 머리 글 없음 · 상세 칸 가독성.
describe('RequestReport', () => {
  it.each([true, false])('puts the question and reply before details (core: %s)', (hasCore) => {
    const sections = [section('요청', ['요약']), section('정할 것', ['결정'])];
    if (hasCore) sections.push(section('핵심', ['한 줄']));
    const { container } = renderReport(report(sections), '결정');
    const order = Array.from(container.querySelectorAll('[data-report-core], [data-report-section]'), (el) =>
      el.getAttribute('aria-label'),
    );
    expect(order).toEqual(hasCore ? ['핵심', '정할 것', '요청'] : ['정할 것', '요청']);
    expect(within(screen.getByRole('region', { name: '정할 것' })).getByRole('textbox')).toBeTruthy();
  });

  it.each(['요청 원문', '조사 기록'])('folds %s until opened', (name) => {
    renderReport(report([section(name, ['긴 기록'])]));
    const toggle = screen.getByText(`${name} 보기`);
    const details = toggle.closest('details');
    expect(details?.open).toBe(false);
    fireEvent.click(toggle);
    expect(details?.open).toBe(true);
    fireEvent.click(toggle);
    expect(details?.open).toBe(false);
  });

  it('puts the 「핵심」 section right under the title, whatever its order among the sections', () => {
    renderReport(
      report([
        section('요청', ['메일 머리 글과 이전 이력 줄을 없애 달라는 요청입니다.']),
        section('지금까지 정한 것', ['머리 글을 지우기로 했습니다.']),
        section('핵심', ['머리 글 두 개를 지우고 핵심 요약을 맨 위에 보입니다.']),
      ]),
    );
    const article = screen.getByRole('article', { name: MAIL_REPORT.region });
    const core = within(article).getByRole('region', { name: '핵심' });
    expect(core.hasAttribute('data-report-core')).toBe(true);
    // 제목 바로 다음이 핵심 상자
    expect(article.firstElementChild?.tagName).toBe('HEADER');
    expect(article.children[1]).toBe(core);
    // 굵은 큰 글씨 · 옅은 바탕 상자
    const p = core.querySelector('p');
    expect(p?.className).toContain('text-lg');
    expect(p?.className).toContain('font-semibold');
    expect(core.className).toContain('bg-accent/');
    // 아래 칸 목록에는 다시 나오지 않음
    expect(within(article).getAllByRole('region', { name: '핵심' })).toHaveLength(1);
    const names = [...article.querySelectorAll('[data-report-section]')].map((s) =>
      s.getAttribute('aria-label'),
    );
    expect(names).toEqual(['요청', '지금까지 정한 것']);
  });

  it('shows an old page without a 「핵심」 section as before', () => {
    renderReport(report([section('요청', ['요청 글']), section('지금까지 정한 것', ['정한 것'])]));
    expect(document.querySelector('[data-report-core]')).toBeNull();
    expect(
      [...document.querySelectorAll('[data-report-section]')].map((s) => s.getAttribute('aria-label')),
    ).toEqual(['요청', '지금까지 정한 것']);
  });

  it('shows the 「요청」 section open and folds the 「원문」 section behind 「원문 보기」', () => {
    renderReport(
      report([
        section('요청', ['정리한 요청 글입니다.']),
        section('원문', ['여기서 주고받은 메일 2통 이거 필요없고 없애고']),
      ]),
    );
    const request = screen.getByRole('region', { name: '요청' });
    expect(within(request).getByRole('heading', { name: '요청' })).toBeTruthy();
    expect(request.querySelector('details')).toBeNull();

    const original = screen.getByRole('region', { name: '원문' });
    const details = original.querySelector<HTMLDetailsElement>('details[data-report-original]');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    const summary = original.querySelector('summary');
    expect(summary?.textContent).toBe(MAIL_REPORT.originalShow);
    fireEvent.click(summary!);
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain('여기서 주고받은 메일 2통 이거 필요없고 없애고');
  });

  it('has no 「주고받은 메일 N통」 heading over the mail list', () => {
    renderReport(report([section('요청', ['요청 글'])]));
    const mail = screen.getByRole('region', { name: MAIL_REPORT.mailRegion });
    expect(within(mail).queryByRole('heading')).toBeNull();
    expect(mail.textContent).not.toMatch(/주고받은 메일 \d+통/);
    expect(within(mail).getByRole('list', { name: '메일 목록' })).toBeTruthy();
  });

  it('makes the section titles larger than the text and keeps paragraphs relaxed and about 70 characters wide', () => {
    renderReport(report([section('요청', ['첫 문단입니다.', '둘째 문단입니다.'])]));
    const request = screen.getByRole('region', { name: '요청' });
    const heading = within(request).getByRole('heading', { name: '요청' });
    expect(heading.className).toContain('text-lg');
    const paras = [...request.querySelectorAll('p')];
    expect(paras).toHaveLength(2);
    for (const p of paras) {
      expect(p.className).toContain('text-body');
      expect(p.className).toContain('leading-relaxed');
      expect(p.className).toContain('max-w-prose');
    }
    // 칸 안 문단 사이 · 칸 사이 간격
    expect(request.className).toContain('space-y-3');
    expect(request.parentElement?.className).toContain('space-y-8');
  });
});
