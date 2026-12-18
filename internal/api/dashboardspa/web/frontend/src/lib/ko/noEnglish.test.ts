// 화면에 영어 문구가 다시 들어오면 실패하는 시험(허용 목록 방식).
//
// 검사 대상
//  - 모든 화면 소스(.tsx/.ts, 시험 파일 제외)의 JSX 글자
//  - 사람에게 보이는 JSX 속성(title, aria-label, placeholder, alt, label …)에 직접 쓴 문자열
//  - lib/ko 사전의 모든 문자열
// 영어 낱말(알파벳 2자 이상)이 ALLOWED_WORDS에 없으면 실패한다.
// 고유 이름·단위·약어처럼 영어로 둬야 하는 낱말만 허용 목록에 넣는다.

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../..');
const KO_DIR = path.resolve(__dirname);

/** 영어로 남겨 두는 낱말. 대소문자 구분 없음. */
export const ALLOWED_WORDS = new Set(
  [
    // 고유 이름
    'plasma',
    'city',
    'rex',
    'dolt',
    'noms',
    'git',
    'github',
    'slack',
    'claude',
    'codex',
    'gemini',
    'openai',
    'anthropic',
    'supervisor',
    'sse',
    'mcp',
    'tmux',
    'macos',
    'linux',
    'jsonl',
    // 단위·약어
    'kb',
    'mb',
    'gb',
    'tb',
    'ms',
    'cpu',
    'cpus',
    'rss',
    'pr',
    'prs',
    'id',
    'ids',
    'json',
    'api',
    'url',
    'ui',
    'llm',
    'ci',
    'mayor',
    // 담당 이름(규칙 팩 inbox.* 담당 — 화면에서 영어 이름 그대로 부른다)
    'intake',
    'investigator',
    'planner',
    'impl',
    'verifier',
    'reviewer',
    'merger',
    'controller',
    'usd',
    'pid',
    'http',
    'https',
    'toml',
    'html',
    'utc',
    'ok',
    'ai',
    'sha',
    // 명령어·키(화면에 코드로 보이는 것)
    'pc',
    'bd',
    'metadata',
    'rules_describe',
    'in_progress',
    'formula',
    'formulas',
    'mol',
    'max_attempts',
    'needs',
    'condition',
    'steps',
    'check',
    'gate',
  ].map((w) => w.toLowerCase()),
);

/** 사람에게 보이는 JSX 속성. */
const HUMAN_ATTRS = new Set([
  'title',
  'aria-label',
  'aria-description',
  'aria-roledescription',
  'placeholder',
  'alt',
  'label',
  'legend',
  'caption',
  'ariaLabel',
  'emptyMessage',
  'emptyText',
  'heading',
  'description',
  'subtitle',
  'hint',
  'summary',
  'confirmLabel',
  'cancelLabel',
]);

interface Hit {
  file: string;
  line: number;
  text: string;
  words: string[];
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'test' || e.name === 'generated' || e.name === 'node_modules') continue;
      out.push(...sourceFiles(p));
    } else if (
      /\.tsx?$/.test(e.name) &&
      !/\.test\.tsx?$/.test(e.name) &&
      !e.name.endsWith('.d.ts')
    ) {
      out.push(p);
    }
  }
  return out;
}

function englishWords(text: string): string[] {
  // `코드` 안(백틱)과 주소·경로처럼 보이는 조각은 빼고 본다.
  const cleaned = text
    .replace(/`[^`]*`/g, ' ')
    .replace(/\b[\w.-]+\/[\w./-]*/g, ' ')
    .replace(/\$\{[^}]*\}/g, ' ');
  const words = cleaned.match(/[A-Za-z][A-Za-z_]+/g) ?? [];
  return words.filter((w) => !ALLOWED_WORDS.has(w.toLowerCase()));
}

function templateText(n: ts.TemplateExpression): string {
  return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ');
}

function scanFile(file: string, allStrings: boolean): Hit[] {
  return scanSource(file, fs.readFileSync(file, 'utf8'), allStrings);
}

function scanSource(file: string, src: string, allStrings: boolean): Hit[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);
  const hits: Hit[] = [];
  const add = (node: ts.Node, text: string) => {
    const words = englishWords(text);
    if (words.length === 0) return;
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    hits.push({
      file: path.relative(SRC, file),
      line: line + 1,
      text: text.trim().slice(0, 80),
      words,
    });
  };
  const literalText = (n: ts.Node): string | null => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) return templateText(n);
    return null;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isJsxText(n)) {
      add(n, n.text);
    } else if (ts.isJsxAttribute(n) && HUMAN_ATTRS.has(n.name.getText())) {
      const init = n.initializer;
      if (init !== undefined) {
        const direct = literalText(init);
        if (direct !== null) add(init, direct);
        else if (ts.isJsxExpression(init) && init.expression !== undefined) {
          const inner = literalText(init.expression);
          if (inner !== null) add(init.expression, inner);
        }
      }
    } else if (ts.isJsxExpression(n) && n.expression !== undefined && ts.isJsxElement(n.parent)) {
      const inner = literalText(n.expression);
      if (inner !== null) add(n.expression, inner);
    } else if (allStrings) {
      const t = literalText(n);
      if (t !== null && !ts.isImportDeclaration(n.parent) && !ts.isLiteralTypeNode(n.parent)) {
        const isKey = ts.isPropertyAssignment(n.parent) && n.parent.name === n;
        // switch (d.kind) { case 'waking': … } labels are internal keys, not copy.
        const isCaseLabel = ts.isCaseClause(n.parent) && n.parent.expression === n;
        if (!isKey && !isCaseLabel) add(n, t);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

function format(hits: Hit[]): string {
  return hits.map((h) => `${h.file}:${h.line} [${h.words.join(', ')}] ${h.text}`).join('\n');
}

describe('대시보드 한국어 문구', () => {
  it('화면 JSX에 허용 목록 밖의 영어가 없다', () => {
    const hits = sourceFiles(SRC)
      .filter((f) => !f.startsWith(KO_DIR))
      .flatMap((f) => scanFile(f, false));
    expect(format(hits)).toBe('');
  });

  it('lib/ko 사전 문자열에 허용 목록 밖의 영어가 없다', () => {
    const hits = sourceFiles(KO_DIR).flatMap((f) => scanFile(f, true));
    expect(format(hits)).toBe('');
  });

  it('검사기가 영어 문구를 실제로 잡는다', () => {
    const probe = path.join(SRC, 'probe.tsx');
    const src =
      'export const X = () => <p title="Waiting on you">Workers active {\'Plasma City\'} 카드 3 MB</p>;\n';
    const words = scanSource(probe, src, false).flatMap((h) => h.words);
    expect(words).toEqual(['Waiting', 'on', 'you', 'Workers', 'active']);
  });
});
