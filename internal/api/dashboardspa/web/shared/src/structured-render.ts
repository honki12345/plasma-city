// Pure formatting layer for PR #3718's structured transcript rendering, ported
// from the old dashboard's crew.ts at parity (spec: `.dashport-spec/02-old-render.md`).
//
// This module contains NO React and NO DOM construction. Every export returns
// plain strings, string[], or small section objects; the React layer (Slice 3b)
// maps those to JSX. The text content produced here is the parity contract — it
// reproduces the exact `<pre>`/header/diff text the old crew.test.ts asserted.
//
// Because the wire is now typed (Slice 2's `structured-transcript.ts`), these
// helpers operate on the typed fields directly instead of the old
// `recordOf`/`unknown` probing — but the emitted output is byte-for-byte the
// same as the old `append*` helpers (e.g. `appendField` emits a row only for a
// non-empty string; `appendNumber` keeps an explicit zero; `formatUsage`'s
// zero-skip lives in `structured-transcript.ts`).

import { patchTextFromHunks } from './structured-transcript.js';
import type {
  SessionStructuredArgument,
  SessionStructuredBlock,
  SessionStructuredHistory,
  SessionStructuredPlanStep,
  SessionStructuredQuestion,
  SessionStructuredSearchResultItem,
  SessionStructuredSystemEvent,
  SessionStructuredToolError,
  SessionStructuredToolInput,
  SessionStructuredToolResult,
  SessionStructuredTodoItem,
  SessionStructuredUploadedFile,
  SessionStructuredUserPrompt,
} from './structured-transcript.js';
import type { PendingInteraction } from './pending.js';

// `formatUsage` and `patchTextFromHunks` stay owned by `structured-transcript.ts`
// (already barrel-exported there); this module imports them internally and does
// NOT re-export them, so the package barrel has a single source for each symbol.

// ---------------------------------------------------------------------------
// Low-level value coercion (internal). Typed inputs make most of the old
// `recordOf` probing unnecessary, but `formatArgument` still faces genuinely
// `unknown` values (argument records whose `value` can be any JSON type).
// ---------------------------------------------------------------------------

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// ---------------------------------------------------------------------------
// Row helpers (internal). Each mutates the `rows` array in place, matching the
// old crew.ts `append*` signatures and emission rules exactly.
// ---------------------------------------------------------------------------

function appendField(rows: string[], label: string, value: string | undefined): void {
  if (value === undefined || value === '') return;
  rows.push(`${label}: ${value}`);
}

function appendNumber(rows: string[], label: string, value: number | undefined): void {
  if (value === undefined) return;
  rows.push(`${label}: ${String(value)}`);
}

function appendBoolean(rows: string[], label: string, value: boolean | undefined): void {
  if (value === undefined) return;
  rows.push(`${label}: ${String(value)}`);
}

function appendExit(rows: string[], value: number | undefined): void {
  if (value === undefined) return;
  rows.push(`종료 코드 ${String(value)}`);
}

function appendFlags(
  rows: string[],
  structured: Extract<SessionStructuredToolResult, { kind: 'bash' | 'python' | 'glob' }>,
): void {
  if (structured.truncated === true) rows.push('잘림');
  if ('interrupted' in structured && structured.interrupted === true) rows.push('중단됨');
}

function appendStringList(
  rows: string[],
  label: string,
  value: readonly string[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  const parts = value.filter((item) => item !== '');
  if (parts.length === 0) return;
  rows.push(`${label}: ${parts.join(', ')}`);
}

function appendUploadedFiles(
  rows: string[],
  value: readonly SessionStructuredUploadedFile[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push('올린 파일:');
  for (const file of value) {
    const name = file.original_name ?? '';
    const size = file.size ?? '';
    const mime = file.mime_type ?? '';
    const path = file.file_path ?? '';
    const preview = file.preview_url ?? '';
    const detail = [size, mime].filter((part) => part !== '').join(', ');
    const suffix = preview !== '' ? ` 미리보기: ${preview}` : '';
    rows.push(`- ${name}${detail !== '' ? ` (${detail})` : ''}${path !== '' ? `: ${path}` : ''}${suffix}`);
  }
}

function appendIDESelections(
  rows: string[],
  value: readonly { text?: string }[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  const selections = value.map((item) => item.text ?? '').filter((text) => text !== '');
  if (selections.length === 0) return;
  rows.push('선택한 부분:');
  for (const selection of selections) rows.push(`- ${selection}`);
}

function appendPlanSteps(
  rows: string[],
  value: readonly SessionStructuredPlanStep[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push('단계:');
  value.forEach((step, index) => {
    const text = step.step ?? '';
    const status = step.status ?? '';
    const parts = [
      status !== '' ? `[${status}]` : '',
      text !== '' ? text : `단계 ${index + 1}`,
    ].filter((part) => part !== '');
    rows.push(`- ${parts.join(' ')}`);
  });
}

function appendArgumentList(
  rows: string[],
  label: string,
  value: readonly SessionStructuredArgument[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push(`${label}:`);
  for (const item of value) {
    const formatted = formatArgument(item);
    if (formatted !== '') rows.push(`- ${formatted}`);
  }
}

function appendSearchResultItems(
  rows: string[],
  value: readonly SessionStructuredSearchResultItem[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push('결과 항목:');
  value.forEach((item, index) => {
    const title = item.title ?? '';
    const url = item.url ?? '';
    const snippet = item.snippet ?? '';
    const label = title !== '' ? title : `결과 ${index + 1}`;
    const parts = [label, url, snippet].filter((part) => part !== '');
    rows.push(`- ${parts.join(' | ')}`);
  });
}

function appendQuestions(
  rows: string[],
  value: readonly SessionStructuredQuestion[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push('질문 목록:');
  value.forEach((question, index) => {
    const text = question.question ?? '';
    const header = question.header ?? '';
    const multiSelect = question.multi_select === true ? '여러 개 선택' : '';
    const label = text !== '' ? text : `질문 ${index + 1}`;
    const parts = [header, label, multiSelect].filter((part) => part !== '');
    rows.push(`- ${parts.join(' | ')}`);
    const options = question.options;
    if (options !== undefined && options !== null && options.length > 0) {
      const rendered = options
        .map((option) => {
          const optionLabel = option.label ?? '';
          const description = option.description ?? '';
          return [optionLabel, description].filter((part) => part !== '').join(' | ');
        })
        .filter((part) => part !== '');
      if (rendered.length > 0) rows.push(`  선택지: ${rendered.join('; ')}`);
    }
  });
}

function appendTodoList(
  rows: string[],
  label: string,
  value: readonly SessionStructuredTodoItem[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push(`${label}:`);
  value.forEach((todo, index) => {
    const status = todo.status ?? '';
    const content = todo.content ?? '';
    const activeForm = todo.active_form ?? '';
    const priority = todo.priority ?? '';
    const parts = [
      status !== '' ? `[${status}]` : '',
      content !== '' ? content : `할 일 ${index + 1}`,
      priority !== '' ? `우선순위 ${priority}` : '',
      activeForm !== '' ? `(${activeForm})` : '',
    ].filter((part) => part !== '');
    rows.push(`- ${parts.join(' ')}`);
  });
}

function appendToolError(rows: string[], value: SessionStructuredToolError | undefined): void {
  if (value === undefined) return;
  appendField(rows, '오류 종류', value.category);
  appendField(rows, '오류', value.message);
  appendField(rows, '사용자 사유', value.user_reason);
}

// ---------------------------------------------------------------------------
// Inline value / argument formatting.
// ---------------------------------------------------------------------------

/**
 * Render an arbitrary value to a single inline string: `null`/`undefined` → "";
 * a string → itself; number/boolean → `String(value)`; anything else →
 * `JSON.stringify` (falling back to `String` if that throws). Spec §10.
 */
export function formatInlineValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Render a `{name, value}` argument record to `"<name>: <value>"`. A non-record
 * falls back to `formatInlineValue`; a missing `name` defaults to `"argument"`;
 * a non-string `value` is rendered via `formatInlineValue`. Spec §10.
 */
export function formatArgument(value: unknown): string {
  const argument = recordOf(value);
  if (argument === null) return formatInlineValue(value);
  const name = typeof argument.name === 'string' ? argument.name : '인자';
  const argValue = typeof argument.value === 'string' ? argument.value : formatInlineValue(argument.value);
  return `${name}: ${argValue}`;
}

// ---------------------------------------------------------------------------
// CSS-class helpers.
// ---------------------------------------------------------------------------

/**
 * Map a message role to its header class suffix: `assistant`/`agent` →
 * "assistant", `system` → "system", `result` → "result", anything else →
 * "user". Spec §1.
 */
export function roleClass(role: string): string {
  switch ((role ?? '').toLowerCase()) {
    case 'assistant':
    case 'agent':
      return 'assistant';
    case 'system':
      return 'system';
    case 'result':
      return 'result';
    default:
      return 'user';
  }
}

/** Semantic class of a unified-diff line; the React layer maps each kind to a style. */
export type DiffLineKind = 'hunk' | 'file' | 'add' | 'del' | 'context';

/**
 * Classify a unified-diff line. The prefix checks run top-down (first match
 * wins) and the order is load-bearing — `---`/`+++` file headers must be matched
 * before the single `-`/`+` add/del rules. Spec __diffRules__ (the old dashboard
 * baked these into `log-msg-diff-*` CSS classes; the new SPA maps the kind to
 * Tailwind, so this returns the semantic kind, not a class string).
 */
export function diffLineKind(line: string): DiffLineKind {
  if (line.startsWith('@@')) return 'hunk';
  if (
    line.startsWith('diff --git') ||
    line.startsWith('index ') ||
    line.startsWith('*** ') ||
    line.startsWith('---') ||
    line.startsWith('+++')
  ) {
    return 'file';
  }
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'context';
}

// ---------------------------------------------------------------------------
// Interaction / pending.
// ---------------------------------------------------------------------------

/**
 * Render an `interaction` block to its single summary line:
 * `[kind, state, request_id, action, prompt, options.join(", ")]` with the
 * empty parts filtered out and the rest space-joined. `kind` defaults to
 * "interaction". Spec §9.
 */
export function formatInteraction(block: SessionStructuredBlock): string {
  const interaction =
    block.type === 'interaction' || block.type === 'unknown' ? block.interaction : undefined;
  const kind = interaction?.kind ?? '응답 요청';
  const state = interaction?.state ?? '';
  const prompt = interaction?.prompt ?? '';
  const requestID = interaction?.request_id ?? '';
  const action = interaction?.action ?? '';
  const options = interaction?.options?.join(', ') ?? '';
  return [kind, state, requestID, action, prompt, options].filter(Boolean).join(' ');
}

/** Build the `<pre>` rows for a streamed pending-interaction frame. Spec §9. */
export function pendingRows(pending: PendingInteraction): string[] {
  const rows: string[] = [];
  appendField(rows, '종류', pending.kind);
  appendField(rows, '요청 ID', pending.request_id);
  appendField(rows, '요청', pending.prompt);
  appendStringList(rows, '선택지', pending.options === undefined ? undefined : [...pending.options]);
  return rows;
}

// ---------------------------------------------------------------------------
// Metadata / history rows.
// ---------------------------------------------------------------------------

/** Build the user-prompt metadata rows (prompt text, opened/uploaded files, IDE selections). Spec §2. */
export function userPromptRows(prompt: SessionStructuredUserPrompt): string[] {
  const rows: string[] = [];
  appendField(rows, '요청', prompt.text);
  appendStringList(rows, '열린 파일', prompt.opened_files);
  appendUploadedFiles(rows, prompt.uploaded_files);
  appendIDESelections(rows, prompt.selections);
  return rows;
}

/** Build the system-event metadata rows (kind/category/code/message, in order). Spec §3. */
export function systemEventRows(event: SessionStructuredSystemEvent): string[] {
  const rows: string[] = [];
  appendField(rows, '종류', event.kind);
  appendField(rows, '분류', event.category);
  appendField(rows, '코드', event.code);
  appendField(rows, '메시지', event.message);
  return rows;
}

/** Build the structured-history envelope rows in full spec order, including diagnostics. Spec §4. */
export function historyRows(history: SessionStructuredHistory): string[] {
  const rows: string[] = [];
  appendField(rows, '스트림', history.transcript_stream_id);
  appendField(rows, '제공자 세션', history.provider_session_id);
  appendField(rows, '대화', history.logical_conversation_id);
  appendField(rows, 'pc 세션', history.pc_session_id);

  appendField(rows, '세대', history.generation.id);
  appendField(rows, '관측 시각', history.generation.observed_at);

  appendField(rows, '커서', history.cursor.after_entry_id);

  appendField(rows, '연속성', history.continuity.status);
  appendNumber(rows, '압축 횟수', history.continuity.compaction_count);
  if (history.continuity.has_branches === true) rows.push('갈래: 있음');
  appendField(rows, '메모', history.continuity.note);

  appendField(rows, '활동', history.tail_state.activity);
  appendField(rows, '마지막 항목', history.tail_state.last_entry_id);
  appendStringList(rows, '열린 도구', history.tail_state.open_tool_call_ids);
  appendStringList(rows, '대기', history.tail_state.pending_interaction_ids);
  if (history.tail_state.degraded === true) rows.push('불안정: 예');
  appendField(rows, '불안정 이유', history.tail_state.degraded_reason);

  for (const diagnostic of history.diagnostics ?? []) {
    const parts: string[] = [];
    appendField(parts, '코드', diagnostic.code);
    appendNumber(parts, '개수', diagnostic.count);
    appendField(parts, '메시지', diagnostic.message);
    if (parts.length > 0) rows.push(`진단: ${parts.join(', ')}`);
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Image block.
// ---------------------------------------------------------------------------

/** Build the image-block metadata rows (file/url/mime). The `<img>` itself is the React layer's job. Spec §6. */
export function imageRows(block: SessionStructuredBlock): string[] {
  const rows: string[] = [];
  if (block.type !== 'image' && block.type !== 'unknown') return rows;
  appendField(rows, '파일', block.file_path);
  appendField(rows, 'URL', block.image_url);
  appendField(rows, 'MIME', block.mime_type);
  return rows;
}

// ---------------------------------------------------------------------------
// Tool input.
// ---------------------------------------------------------------------------

/**
 * Build the tool-input `<pre>` rows for a `tool_use` block, in the exact
 * appendField/list ordering of the old `renderToolInput`. When the block has no
 * structured input, falls back to a single `formatInlineValue` line (or an empty
 * row list when input is absent). Spec §7.
 */
export function toolInputRows(input: SessionStructuredToolInput): string[] {
  const rows: string[] = [];
  appendField(rows, '종류', input.kind);

  switch (input.kind) {
    case 'command':
      appendField(rows, '명령', input.command);
      appendArgumentRows(rows, input.arguments);
      break;
    case 'stdin':
      appendField(rows, '작업', input.task_id);
      appendField(rows, '연결된 명령', input.linked_command);
      appendField(rows, '글', input.text);
      break;
    case 'code':
      appendField(rows, '언어', input.language);
      appendField(rows, '코드', input.code);
      break;
    case 'patch':
      appendField(rows, '파일', input.file_path);
      appendField(rows, '언어', input.language);
      appendField(rows, '패치', input.patch);
      break;
    case 'write':
      appendField(rows, '파일', input.file_path);
      appendField(rows, '언어', input.language);
      appendField(rows, '글', input.text);
      break;
    case 'glob':
    case 'search':
      appendField(rows, '파일', input.file_path);
      if (input.kind === 'search') appendField(rows, '명령', input.command);
      appendField(rows, '검색어', input.query);
      appendField(rows, '패턴', input.pattern);
      appendArgumentRows(rows, input.arguments);
      break;
    case 'fetch':
      appendField(rows, 'URL', input.url);
      appendField(rows, '요청', input.prompt);
      break;
    case 'file':
      appendField(rows, '파일', input.file_path);
      appendField(rows, '언어', input.language);
      appendField(rows, '명령', input.command);
      break;
    case 'todo':
      appendTodoList(rows, '할 일', input.todos);
      break;
    case 'plan':
      appendField(rows, '계획', input.plan);
      appendField(rows, '설명', input.explanation);
      appendPlanSteps(rows, input.steps);
      break;
    case 'question':
      appendField(rows, '질문', input.question);
      appendStringList(rows, '선택지', input.options);
      break;
    case 'task':
      appendField(rows, '요청', input.prompt);
      appendField(rows, '작업', input.task_id);
      appendField(rows, '작업 종류', input.task_type);
      appendField(rows, '작업 상태', input.task_status);
      appendField(rows, '설명', input.description);
      break;
    case 'text':
      appendField(rows, '글', input.text);
      break;
    case 'arguments':
      appendArgumentRows(rows, input.arguments);
      break;
    case 'unknown':
      appendField(rows, '파일', input.file_path);
      appendField(rows, '언어', input.language);
      appendField(rows, 'URL', input.url);
      appendField(rows, '요청', input.prompt);
      appendField(rows, '작업', input.task_id);
      appendField(rows, '작업 종류', input.task_type);
      appendField(rows, '작업 상태', input.task_status);
      appendField(rows, '설명', input.description);
      appendField(rows, '질문', input.question);
      appendStringList(rows, '선택지', input.options);
      appendField(rows, '명령', input.command);
      appendField(rows, '연결된 명령', input.linked_command);
      appendField(rows, '코드', input.code);
      appendField(rows, '검색어', input.query);
      appendField(rows, '패턴', input.pattern);
      appendField(rows, '계획', input.plan);
      appendField(rows, '설명', input.explanation);
      appendPlanSteps(rows, input.steps);
      appendField(rows, '글', input.text);
      appendField(rows, '패치', input.patch);
      appendTodoList(rows, '할 일', input.todos);
      appendArgumentRows(rows, input.arguments);
      break;
  }
  if (rows.length === 0) rows.push(formatInlineValue(input));
  return rows;
}

function appendArgumentRows(
  rows: string[],
  value: readonly SessionStructuredArgument[] | null | undefined,
): void {
  if (value === undefined || value === null || value.length === 0) return;
  rows.push(...value.map((argument) => formatArgument(argument)));
}

// ---------------------------------------------------------------------------
// Tool result.
// ---------------------------------------------------------------------------

/** A rendered tool-result: the title `kind`, the `<pre>` body text, and the diff text (empty when none). */
export interface ToolResultSections {
  kind: string;
  body: string;
  diff: string;
}

/**
 * Build the body + diff text for a `tool_result` block, reproducing the old
 * `renderToolResult`: a common preamble (kind/file/language/error), a per-kind
 * branch (bash, python, stdin, edit, read, write, fetch, todo, plan, question,
 * task, and the shared grep|search|glob branch), and a generic fallback. The
 * `body` is `lines.filter(Boolean).join("\n")`; the `diff` is the edit/write
 * patch text. When the block carries no structured payload, the body comes from
 * `block.content` and `kind` is "result". Spec §8 + __perKindRendering__.
 */
export function toolResultSections(block: SessionStructuredBlock): ToolResultSections {
  const structured =
    block.type === 'tool_result' || block.type === 'unknown' ? block.structured : undefined;
  if (structured === undefined) {
    const content =
      block.type === 'tool_result' || block.type === 'unknown' ? block.content : undefined;
    if (typeof content === 'string') return { kind: '도구', body: content, diff: '' };
    if (content !== undefined)
      return { kind: '도구', body: formatInlineValue(content), diff: '' };
    return { kind: '도구', body: '', diff: '' };
  }

  const kind = structured.kind;
  const lines: string[] = [];
  appendField(lines, '종류', kind);
  appendField(lines, '파일', 'file_path' in structured ? structured.file_path : undefined);
  appendField(lines, '언어', 'language' in structured ? structured.language : undefined);
  appendToolError(lines, structured.error);

  if (structured.kind === 'bash') {
    appendField(lines, '명령', structured.command);
    appendField(lines, '작업', structured.task_id);
    appendField(lines, '작업 상태', structured.task_status);
    appendField(lines, '표준 출력', structured.stdout);
    appendField(lines, '표준 오류', structured.stderr);
    appendNumber(lines, '표준 출력 줄 수', structured.stdout_lines);
    appendNumber(lines, '표준 오류 줄 수', structured.stderr_lines);
    appendField(lines, '시각', structured.timestamp);
    appendExit(lines, structured.exit_code);
    appendFlags(lines, structured);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'python') {
    appendField(lines, '코드', structured.code);
    appendField(lines, '표준 출력', structured.stdout);
    appendField(lines, '표준 오류', structured.stderr);
    appendExit(lines, structured.exit_code);
    appendFlags(lines, structured);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'stdin') {
    appendField(lines, '작업', structured.task_id);
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'edit') {
    const patch = (structured.patch ?? '') || patchTextFromHunks(structured.patch_hunks);
    appendField(lines, '바꾸기 전', structured.old_string);
    appendField(lines, '바꾼 뒤', structured.new_string);
    appendField(lines, '원래 파일', structured.original_file);
    appendBoolean(lines, '모두 바꾸기', structured.replace_all);
    appendBoolean(lines, '사용자 수정', structured.user_modified);
    appendField(lines, '내용', structured.content);
    return { kind, body: joinBody(lines), diff: patch };
  }
  if (structured.kind === 'read') {
    appendField(lines, '내용', structured.content);
    appendNumber(lines, '시작 줄', structured.start_line);
    appendNumber(lines, '줄 수', structured.num_lines);
    appendNumber(lines, '전체 줄 수', structured.total_lines);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'write') {
    const patch = (structured.patch ?? '') || patchTextFromHunks(structured.patch_hunks);
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    appendNumber(lines, '시작 줄', structured.start_line);
    appendNumber(lines, '줄 수', structured.num_lines);
    appendNumber(lines, '전체 줄 수', structured.total_lines);
    return { kind, body: joinBody(lines), diff: patch };
  }
  if (structured.kind === 'fetch') {
    appendField(lines, 'URL', structured.url);
    appendNumber(lines, '상태 코드', structured.status_code);
    appendField(lines, '상태 문구', structured.status_text);
    appendNumber(lines, '바이트', structured.bytes);
    appendNumber(lines, '걸린 시간(ms)', structured.duration_ms);
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'todo') {
    appendField(lines, '내용', structured.content);
    appendTodoList(lines, '이전 할 일', structured.old_todos);
    appendTodoList(lines, '새 할 일', structured.new_todos);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'plan') {
    appendField(lines, '계획', structured.plan);
    appendField(lines, '설명', structured.explanation);
    appendPlanSteps(lines, structured.steps);
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'question') {
    appendField(lines, '질문', structured.question);
    appendQuestions(lines, structured.questions);
    appendStringList(lines, '선택지', structured.options);
    appendField(lines, '답', structured.answer);
    appendArgumentList(lines, '답 목록', structured.answers);
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'task') {
    appendField(lines, '작업', structured.task_id);
    appendField(lines, '작업 종류', structured.task_type);
    appendField(lines, '작업 상태', structured.task_status);
    appendField(lines, '설명', structured.description);
    appendNumber(lines, '전체 걸린 시간(ms)', structured.total_duration_ms);
    appendNumber(lines, '전체 토큰', structured.total_tokens);
    appendNumber(lines, '전체 도구 호출', structured.total_tool_use_count);
    appendField(lines, '출력', structured.output);
    appendField(lines, '표준 출력', structured.stdout);
    appendField(lines, '표준 오류', structured.stderr);
    appendExit(lines, structured.exit_code);
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    return { kind, body: joinBody(lines), diff: '' };
  }
  if (structured.kind === 'grep' || structured.kind === 'search') {
    if (
      structured.filenames !== undefined &&
      structured.filenames !== null &&
      structured.filenames.length > 0
    ) {
      appendField(lines, '파일', structured.filenames.join(', '));
    }
    appendField(lines, '검색어', structured.query);
    appendField(lines, '방식', structured.mode);
    appendArgumentList(lines, '개수', structured.counts);
    appendSearchResultItems(lines, structured.result_items);
    appendField(lines, '내용', structured.content);
    appendNumber(lines, '파일 수', structured.num_files);
    appendNumber(lines, '결과 수', structured.num_results);
    appendNumber(lines, '걸린 시간(ms)', structured.duration_ms);
    appendNumber(lines, '적용 한도', structured.applied_limit);
    appendNumber(lines, '줄 수', structured.num_lines);
    return { kind, body: joinBody(lines), diff: '' };
  }

  if (structured.kind === 'glob') {
    if (
      structured.filenames !== undefined &&
      structured.filenames !== null &&
      structured.filenames.length > 0
    ) {
      appendField(lines, '파일', structured.filenames.join(', '));
    }
    appendField(lines, '내용', structured.content);
    appendNumber(lines, '파일 수', structured.num_files);
    appendNumber(lines, '걸린 시간(ms)', structured.duration_ms);
    appendNumber(lines, '줄 수', structured.num_lines);
    appendFlags(lines, structured);
    return { kind, body: joinBody(lines), diff: '' };
  }

  if (structured.kind === 'text') {
    appendField(lines, '내용', structured.content);
    appendField(lines, '글', structured.text);
    return { kind, body: joinBody(lines), diff: '' };
  }

  appendField(lines, '내용', structured.content);
  appendField(lines, '글', structured.text);
  appendField(lines, '표준 출력', structured.stdout);
  appendField(lines, '표준 오류', structured.stderr);
  appendExit(lines, structured.exit_code);
  if (lines.length === 1) lines.push(formatInlineValue(structured));
  return { kind, body: joinBody(lines), diff: '' };
}

/** Body text = the non-empty result lines joined by newlines (mirrors `toolResultNodes`). */
function joinBody(lines: string[]): string {
  return lines.filter(Boolean).join('\n');
}
