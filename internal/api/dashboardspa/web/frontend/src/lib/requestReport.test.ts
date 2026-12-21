import { describe, expect, it } from 'vitest';
import type { SupervisorBead } from '../supervisor/beadReads';
import {
  buildRequestReport,
  isQuestionSubject,
  isRequestCard,
  parseReportCards,
  pendingQuestion,
  splitReportItems,
} from './requestReport';

function bead(id: string, metadata: Record<string, string>, extra: Partial<SupervisorBead> = {}): SupervisorBead {
  return {
    id,
    title: `${id} title`,
    status: 'open',
    issue_type: 'task',
    created_at: '2026-12-21T02:00:00Z',
    metadata,
    ...extra,
  };
}

describe('splitReportItems', () => {
  it('splits a 「·」-joined line into one item per line (훈기님: 줄바꿈 목록)', () => {
    expect(splitReportItems('요청마다 보고서 한 편 · 이름은 쓰지 않음 · 다른 방향은 아래에 새 카드')).toEqual([
      '요청마다 보고서 한 편',
      '이름은 쓰지 않음',
      '다른 방향은 아래에 새 카드',
    ]);
  });

  it('keeps a 「·」 inside brackets and splits on newlines and list marks', () => {
    expect(splitReportItems('칸은 「조사 · 결정 · 결과물」\n- 버튼은 한 번 더 확인 · 글 칸은 열림')).toEqual([
      '칸은 「조사 · 결정 · 결과물」',
      '버튼은 한 번 더 확인',
      '글 칸은 열림',
    ]);
  });

  it('leaves an unspaced middle dot alone and drops empty items', () => {
    expect(splitReportItems('A·B·C 세 안 모두 쓰지 않음\n\n')).toEqual(['A·B·C 세 안 모두 쓰지 않음']);
  });
});

describe('parseReportCards', () => {
  it('reads the agent-written cards, folded first and the new direction below', () => {
    const cards = parseReportCards({
      'report.cards': JSON.stringify([
        {
          title: '메일함 화면 배치 바꾸기',
          state: 'folded',
          note: '다른 방향으로',
          research: '지금 메일함은 일마다 메일 한 통',
          decision: ['A·B·C 세 안 모두 쓰지 않음'],
          artifacts: [{ label: '시안 그림 4장', href: '/x/.pc/mail-attachments/a.png' }],
        },
        {
          title: '요청마다 보고서 한 편으로 받기',
          decision: '요청마다 보고서 한 편 · 칸 이름은 명사로',
          artifacts: 'https://github.com/o/r/pull/7',
        },
        { title: '' },
      ]),
    });
    expect(cards).toEqual([
      {
        title: '메일함 화면 배치 바꾸기',
        folded: true,
        note: '다른 방향으로',
        research: ['지금 메일함은 일마다 메일 한 통'],
        decision: ['A·B·C 세 안 모두 쓰지 않음'],
        artifacts: [{ label: '시안 그림 4장', href: '/x/.pc/mail-attachments/a.png' }],
      },
      {
        title: '요청마다 보고서 한 편으로 받기',
        folded: false,
        note: '',
        research: [],
        decision: ['요청마다 보고서 한 편', '칸 이름은 명사로'],
        artifacts: [{ label: 'PR #7', href: 'https://github.com/o/r/pull/7' }],
      },
    ]);
  });

  it('is null when missing or malformed', () => {
    expect(parseReportCards({})).toBeNull();
    expect(parseReportCards({ 'report.cards': '{nope' })).toBeNull();
    expect(parseReportCards({ 'report.cards': '[]' })).toBeNull();
  });
});

describe('buildRequestReport', () => {
  it('derives one card from what the request and its steps already record', () => {
    const request = bead(
      'ca-req',
      { 'inbox.workflow': 'ca-wf', 'inbox.thread': 't-1' },
      { external_ref: 'https://github.com/o/r/pull/9', updated_at: '2026-12-21T03:25:00Z' },
    );
    const steps = [
      bead('ca-inv', { 'evidence.cause': '지금 메일함은 일마다 메일 한 통 · 줄씩 쌓임' }, { updated_at: '2026-12-21T02:10:00Z' }),
      bead(
        'ca-plan',
        {
          'ask.what': '메일함을 보고서 모양으로 바꿀 안',
          'inbox.scope': '안 2 · 칸은 「조사 · 결정 · 결과물」',
          'evidence.design': '/c/.pc/mail-attachments/plan2.png',
        },
        { updated_at: '2026-12-21T03:20:00Z' },
      ),
    ];
    const report = buildRequestReport(request, steps);
    expect(report.requestId).toBe('ca-req');
    expect(report.updatedAt).toBe('2026-12-21T03:25:00Z');
    expect(report.title).toBe('메일함을 보고서 모양으로 바꿀 안');
    expect(report.cards).toEqual([
      {
        title: '메일함을 보고서 모양으로 바꿀 안',
        folded: false,
        note: '',
        research: ['지금 메일함은 일마다 메일 한 통', '줄씩 쌓임'],
        decision: ['안 2', '칸은 「조사 · 결정 · 결과물」'],
        artifacts: [
          { label: '시안 그림', href: '/c/.pc/mail-attachments/plan2.png' },
          { label: 'PR #9', href: 'https://github.com/o/r/pull/9' },
        ],
      },
    ]);
  });

  it('uses the agent-written cards when present', () => {
    const request = bead('ca-req', {
      'inbox.workflow': 'ca-wf',
      'report.cards': JSON.stringify([{ title: '첫 방향', state: 'folded' }, { title: '둘째 방향' }]),
    });
    const report = buildRequestReport(request, []);
    expect(report.cards.map((c) => [c.title, c.folded])).toEqual([
      ['첫 방향', true],
      ['둘째 방향', false],
    ]);
    expect(report.title).toBe('둘째 방향');
  });
});

describe('isRequestCard', () => {
  it('is a request card only with a workflow or written report cards', () => {
    expect(isRequestCard(bead('a', { 'inbox.workflow': 'wf' }))).toBe(true);
    expect(isRequestCard(bead('b', { 'report.cards': '[{"title":"x"}]' }))).toBe(true);
    expect(isRequestCard(bead('c', { 'inbox.thread': 't' }))).toBe(false);
    expect(isRequestCard(null)).toBe(false);
  });
});

describe('pendingQuestion', () => {
  it('drops the 머리말 · 판정 · card id from a decision subject', () => {
    expect(
      pendingQuestion('[결정] 시안선택: ca-fhac1n 메일함을 보고서 모양으로 바꿀 안 — 어느 것으로 만들지'),
    ).toBe('메일함을 보고서 모양으로 바꿀 안 — 어느 것으로 만들지');
    expect(pendingQuestion('Re: [질문] 저장소모름: ca-x1 어느 저장소인가요')).toBe('어느 저장소인가요');
    expect(pendingQuestion('그냥 제목')).toBe('그냥 제목');
  });

  it('tells question mail by its subject', () => {
    expect(isQuestionSubject('[결정] 승인필요: ca-1 병합')).toBe(true);
    expect(isQuestionSubject('Re: [질문] x')).toBe(true);
    expect(isQuestionSubject('[알림] x')).toBe(false);
  });
});
