import { describe, expect, it } from 'vitest';
import type { SupervisorBead } from '../supervisor/beadReads';
import {
  buildMailReport,
  buildRequestReport,
  buildThreadReport,
  changedKeys,
  choicesFromBody,
  isQuestionSubject,
  isRequestCard,
  parseReportVersions,
  pendingQuestion,
  pendingSectionIndex,
  pickThreadReportHolder,
  sectionName,
  stripCardIds,
  toParagraphs,
  type ReportVersion,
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

const V1 = {
  v: 1,
  at: '2026-12-21T05:00:00Z',
  by: 'inbox.planner',
  change: '처음 씀',
  sections: [
    { name: '무엇이 불편했나', text: '결정 메일만 봐서는 고를 수 없었습니다.\n\n메일이 접혀 있었습니다.' },
    {
      name: '지금 정할 것',
      text: '보고서 모양을 골라 주세요.',
      choices: [
        { name: 'A', text: '문서 한 장', recommended: true },
        { name: 'B', text: '판마다 쌓기', recommended: false },
      ],
      images: ['/city/.pc/mail-attachments/a.png'],
    },
  ],
};
const V2 = {
  ...V1,
  v: 2,
  change: '바뀐 곳: 지금 정할 것에 안 3개',
  sections: [
    V1.sections[0],
    { name: '지금까지 정한 것', text: '보고서 한 장으로 하기로 하셨습니다.' },
    {
      ...V1.sections[1],
      choices: [...(V1.sections[1]?.choices ?? []), { name: 'C', text: '그림 보드', recommended: false }],
    },
  ],
};

describe('parseReportVersions', () => {
  it('reads report.v1 … report.vN in order and splits text into paragraphs', () => {
    const versions = parseReportVersions({
      'report.version': '2',
      'report.v2': JSON.stringify(V2),
      'report.v1': JSON.stringify(V1),
      'report.v3': '{not json',
    });
    expect(versions.map((v) => v.v)).toEqual([1, 2]);
    expect(versions[0]?.sections[0]?.paragraphs).toEqual([
      '결정 메일만 봐서는 고를 수 없었습니다.',
      '메일이 접혀 있었습니다.',
    ]);
    // 옛 칸 이름 「무엇이 불편했나」는 「요청」으로 읽는다(ca-01zasd).
    expect(versions[1]?.sections.map((s) => s.name)).toEqual(['요청', '지금까지 정한 것', '정할 것']);
    expect(versions[1]?.sections[2]?.choices.map((c) => c.name)).toEqual(['A', 'B', 'C']);
  });
});

describe('changedKeys', () => {
  it('marks only paragraphs the previous version did not have', () => {
    const [v1, v2] = parseReportVersions({ 'report.v1': JSON.stringify(V1), 'report.v2': JSON.stringify(V2) }) as [
      ReportVersion,
      ReportVersion,
    ];
    expect(changedKeys(undefined, v1).size).toBe(0);
    expect([...changedKeys(v1, v2)].map((k) => k.replace('\u0000', ' | '))).toEqual([
      '지금까지 정한 것 | p:보고서 한 장으로 하기로 하셨습니다.',
      '정할 것 | c:C. 그림 보드',
    ]);
  });
});

describe('buildRequestReport', () => {
  it('uses the request card title and the written versions', () => {
    const req = bead('ca-req', { 'inbox.workflow': 'wf', 'report.v1': JSON.stringify(V1) }, { title: '메일 접기 제거' });
    const r = buildRequestReport(req, []);
    expect(r.title).toBe('메일 접기 제거');
    expect(r.derived).toBe(false);
    expect(r.versions).toHaveLength(1);
    expect(pendingSectionIndex(r.versions[0]?.sections ?? [])).toBe(1);
  });

  it('keeps the written question and images once when the mail repeats its choices', () => {
    const req = bead('ca-req', { 'report.v1': JSON.stringify(V1) });
    const page = buildRequestReport(req, [], {
      question: '보고서 모양을 골라 주세요.', choices: V1.sections[1]?.choices ?? [], images: [],
    });
    const sections = page.versions[0]?.sections ?? [];
    expect(sections).toHaveLength(2);
    expect(sections[pendingSectionIndex(sections)]).toMatchObject({
      pending: true, images: V1.sections[1]?.images, paragraphs: ['보고서 모양을 골라 주세요.'],
    });
  });

  it('does not use identical choices as proof that two questions are the same', () => {
    const choices = [
      { name: 'A', text: '진행', recommended: true },
      { name: 'B', text: '보류', recommended: false },
    ];
    const old = { name: '정할 것', text: '시안 작업을 시작할까요?', choices, images: ['old.png'] };
    const req = bead('ca-req', { 'report.v1': JSON.stringify({ sections: [old] }) });
    const question = '운영 배포를 시작할까요?';
    const page = buildRequestReport(req, [], { question, choices, images: ['current.png'] });
    const sections = page.versions[0]?.sections ?? [];
    expect(sections[pendingSectionIndex(sections)]).toMatchObject({
      paragraphs: [question], images: ['current.png'], choices, pending: true,
    });
    expect(sections[0]).toMatchObject({ name: '이전 질문', paragraphs: [old.text] });
  });

  it.each([
    [{ name: '핫픽스 승인', text: '', recommended: false }],
    [{ name: 'A', text: '승인', recommended: true }, { name: 'B', text: '보류', recommended: false }],
    [],
  ].map((choices) => ({ choices })))('separates later approval from old options: $choices', ({ choices }) => {
    const req = bead('ca-req', { 'report.v1': JSON.stringify(V1) });
    const page = buildRequestReport(req, [], { question: '병합을 승인할까요?', choices, images: [] });
    const sections = page.versions[0]?.sections ?? [];
    expect(sections[1]).toMatchObject({ name: '이전 질문', choices: V1.sections[1]?.choices });
    expect(sections[pendingSectionIndex(sections)]).toMatchObject({
      name: '정할 것', paragraphs: ['병합을 승인할까요?'], choices, pending: true,
    });
  });

  it('adds an open question to a written request without a decision section', () => {
    const req = bead('ca-req', {
      'report.v1': JSON.stringify({ sections: [{ name: '요청', text: '요약' }] }),
    });
    const page = buildRequestReport(req, [], { question: '승인할까요?', choices: [], images: [] });
    expect(page.versions[0]?.sections[1]).toMatchObject({
      name: '정할 것',
      paragraphs: ['승인할까요?'],
      pending: true,
    });
  });

  it('keeps staff summaries separate from the original request and investigation', () => {
    const req = bead('ca-req', { 'report.request_summary': '첫 줄부터 보여 주세요.' }, { description: '긴 요청' });
    const step = bead('st', { 'report.research_summary': '화면이 먼저 이동합니다.', 'evidence.cause': '기술 기록' });
    const page = buildRequestReport(req, [step]).versions[0];
    expect(page?.sections.map((s) => [s.name, ...s.paragraphs])).toEqual([
      ['요청', '첫 줄부터 보여 주세요.'],
      ['요청 원문', '긴 요청'],
      ['알아본 것', '화면이 먼저 이동합니다.'],
      ['조사 기록', '기술 기록'],
    ]);
  });

  it('derives one page from the records when no version is written yet', () => {
    const req = bead(
      'ca-req',
      {
        'inbox.workflow': 'wf',
        'inbox.scope': 'A안 문서 한 장 + 접기 없앰(ca-zhfyql PR #100과 맞춤) + 그림 그대로',
      },
      {
        title: '메일 접기 제거와 시안 사진 누락 수정 요청',
        description:
          '메일: 훈기님 · 고칠 점 (ca-wisp-rkoxg)\n\n접어 놓지 마세요\n그냥 목록으로\n\n첨부: /city/.pc/mail-attachments/shot.png',
        external_ref: 'https://github.com/o/r/pull/7',
      },
    );
    const step = bead('st', { 'evidence.cause': '메일이 접힌 채로 나옴' });
    const r = buildRequestReport(req, [step], {
      question: '보고서 모양 고르기',
      choices: [{ name: 'A', text: '문서 한 장', recommended: true }],
      images: ['/city/.pc/mail-attachments/plan.png'],
    });
    expect(r.derived).toBe(true);
    const s = r.versions[0]?.sections ?? [];
    expect(s.map((x) => x.name)).toEqual(['요청 원문', '조사 기록', '지금까지 정한 것', '만든 것', '정할 것']);
    expect(s[0]?.paragraphs).toEqual(['접어 놓지 마세요 그냥 목록으로']);
    expect(s[0]?.images).toEqual(['/city/.pc/mail-attachments/shot.png']);
    expect(s[2]?.paragraphs).toEqual(['A안 문서 한 장', '접기 없앰(PR #100과 맞춤)', '그림 그대로']);
    expect(s[3]?.paragraphs).toEqual(['https://github.com/o/r/pull/7']);
    expect(s[4]?.pending).toBe(true);
    expect(s[4]?.images).toEqual(['/city/.pc/mail-attachments/plan.png']);
  });
});

describe('sectionName', () => {
  it('reads the old 「무엇이 불편했나」 as 「요청」 and keeps the others (ca-01zasd)', () => {
    expect(sectionName('무엇이 불편했나')).toBe('요청');
    expect(sectionName('핵심')).toBe('핵심');
    expect(sectionName('원문')).toBe('원문');
    expect(sectionName('지금 정할 것')).toBe('정할 것');
  });

  it('keeps the changed marks stable when an old page used the old name and the new page the new one', () => {
    const old = { ...V1, sections: [V1.sections[0]] };
    const renamed = { ...V1, v: 2, sections: [{ ...V1.sections[0], name: '요청' }] };
    const versions = parseReportVersions({
      'report.v1': JSON.stringify(old),
      'report.v2': JSON.stringify(renamed),
    });
    expect(changedKeys(versions[0], versions[1] as ReportVersion).size).toBe(0);
  });
});

describe('buildMailReport', () => {
  it('shapes an open question in a mail-only thread as a report with one 지금 정할 것 section', () => {
    const r = buildMailReport([{ subject: '[결정] 시안선택: ca-x 탭 여백', created_at: 't1' }], {
      question: '탭 여백',
      choices: choicesFromBody('A. 8px ★\nB. 12px'),
      images: ['/c/.pc/mail-attachments/a.png'],
    });
    expect(r?.title).toBe('탭 여백');
    expect(r?.versions[0]?.sections.map((s) => s.name)).toEqual(['정할 것']);
    expect(r?.versions[0]?.sections[0]?.choices).toEqual([
      { name: 'A', text: '8px', recommended: true },
      { name: 'B', text: '12px', recommended: false },
    ]);
    expect(r?.versions[0]?.sections[0]?.images).toEqual(['/c/.pc/mail-attachments/a.png']);
  });

  it('is null when nothing is waiting for an answer', () => {
    expect(buildMailReport([{ subject: 's', created_at: 't' }], null)).toBeNull();
  });
});

describe('buildThreadReport (mayor 답 보고서 · ca-nt6s46)', () => {
  const mayorV1 = {
    v: 1,
    at: '2026-12-21T08:00:00Z',
    by: 'inbox.mayor',
    change: '처음 씀',
    sections: [
      { name: '물어보신 것', text: '왜 보고서로 안 나오나요?' },
      { name: '답', text: '질문이 있는 대화에만 보고서를 띄웠습니다.' },
    ],
  };
  const holder = (v: Record<string, string>) =>
    bead('ca-wisp-m1', { 'report.thread': 'thread-1', ...v }, { issue_type: 'message' });

  it('uses the versions on the holder mail with the thread subject as title', () => {
    const r = buildThreadReport(
      holder({ 'report.version': '1', 'report.v1': JSON.stringify(mayorV1) }),
      'Re: [결정] 시안선택: ca-x 왜 보고서 안 나와',
    );
    expect(r?.title).toBe('왜 보고서 안 나와');
    expect(r?.derived).toBe(false);
    expect(r?.versions.map((v) => v.v)).toEqual([1]);
    expect(r?.versions[0]?.sections.map((s) => s.name)).toEqual(['물어보신 것', '답']);
  });

  it('adds 지금 정할 것 for an open question when the page has none', () => {
    const r = buildThreadReport(
      holder({ 'report.version': '1', 'report.v1': JSON.stringify(mayorV1) }),
      's',
      { question: '어느 쪽', choices: [{ name: 'A', text: '하나', recommended: true }], images: [] },
    );
    const sections = r?.versions[0]?.sections ?? [];
    expect(sections.map((s) => s.name)).toEqual(['물어보신 것', '답', '정할 것']);
    expect(pendingSectionIndex(sections)).toBe(2);
  });

  it('is null without a version and falls back to a plain title', () => {
    expect(buildThreadReport(holder({}), 's')).toBeNull();
    expect(
      buildThreadReport(holder({ 'report.version': '1', 'report.v1': JSON.stringify(mayorV1) }), '')
        ?.title,
    ).toBe('메일 대화');
  });

  it('picks the holder with the newest version', () => {
    const a = bead('a', { 'report.version': '1' });
    const b = bead('b', { 'report.version': '3' });
    expect(pickThreadReportHolder([a, b])?.id).toBe('b');
    expect(pickThreadReportHolder([bead('c', {})])).toBeNull();
  });
});

describe('text helpers', () => {
  it('toParagraphs joins lines and drops list marks', () => {
    expect(toParagraphs('- 하나\n- 둘\n\n셋')).toEqual(['하나 둘', '셋']);
  });

  it('stripCardIds removes card numbers and empty brackets', () => {
    expect(stripCardIds('고칠 점 (ca-wisp-rkoxg)')).toBe('고칠 점');
    expect(stripCardIds('관련: ca-zhfyql · ca-a8i4rq 화면')).toBe('관련: 화면');
  });

  it('choicesFromBody reads 「A. …」 lines up to 좋은 점', () => {
    expect(choicesFromBody('A. 세 칸 보고서 — 좋은 점: 짧음 ★추천\nB) 시간순')).toEqual([
      { name: 'A', text: '세 칸 보고서', recommended: true },
      { name: 'B', text: '시간순', recommended: false },
    ]);
  });
});

describe('pendingQuestion', () => {
  it('drops the tag, verdict and card number from a decision subject', () => {
    expect(pendingQuestion('Re: [결정] 시안선택: ca-x1 메일함을 어떻게 — 어느 것으로')).toBe('메일함을 어떻게 — 어느 것으로');
  });

  it('keeps other subjects with only Re: removed', () => {
    expect(pendingQuestion('Re: 그냥 메일')).toBe('그냥 메일');
  });
});

describe('isQuestionSubject', () => {
  it('detects [결정]·[질문] mail', () => {
    expect(isQuestionSubject('[결정] 승인필요: ca-x 병합')).toBe(true);
    expect(isQuestionSubject('Re: [질문] 저장소모름: ca-x 어느 저장소')).toBe(true);
    expect(isQuestionSubject('[알림] 끝남')).toBe(false);
  });
});

describe('isRequestCard', () => {
  it('is a request card when it carries a workflow or a written report', () => {
    expect(isRequestCard(bead('a', { 'inbox.workflow': 'wf' }))).toBe(true);
    expect(isRequestCard(bead('b', { 'report.version': '1' }))).toBe(true);
    expect(isRequestCard(bead('c', {}))).toBe(false);
    expect(isRequestCard(null)).toBe(false);
  });
});
