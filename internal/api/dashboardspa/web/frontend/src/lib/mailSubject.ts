// 메일 제목 앞에 쌓이는 답장·전달 머리말(Re:·RE:·Fwd:·FW:·답장:·전달:)을 다룬다.
// 서버 답장 제목(internal/mail/beadmail deriveReplyTitle)과 같은 규칙이다.

const SUBJECT_PREFIX = /^(re|fw|fwd|답장|전달)\s*:\s*/i;

/** 제목 앞의 답장·전달 머리말을 모두 뗀다: 「Re: 전달: Re: X」 → 「X」. */
export function stripMailSubjectPrefixes(subject: string): string {
  let s = subject.trim();
  for (;;) {
    const next = s.replace(SUBJECT_PREFIX, '');
    if (next === s) return s;
    s = next;
  }
}
