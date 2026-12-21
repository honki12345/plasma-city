import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { isPoolWorkerSender, selectOperatorActionableUnread } from 'gas-city-dashboard-shared';
import { formatApiError } from '../api/client';
import { useCachedData } from '../hooks/useCachedData';
import { useAttentionModel } from '../attention/context';
import { attentionDataProps, resourceAttentionSeverity } from '../attention/routeHighlight';
import { Button } from '../components/Button';
import { GroupedTable } from '../components/GroupedTable';
import { ListSearchBar } from '../components/ListSearchBar';
import { PageHeader } from '../components/PageHeader';
import { SseIndicator } from '../components/SseIndicator';
import { type TableColumn } from '../components/Table';
import { AgentPanel } from '../components/AgentPanel';
import { ComposeModal } from '../components/mail/ComposeModal';
import { isComposeShortcut, isTypingTarget } from '../components/mail/composeShortcut';
import { MailPartyName } from '../components/mail/MailPartyName';
import { ThreadMessage } from '../components/mail/ThreadMessage';
import { ThreadConversation } from '../components/mail/ThreadConversation';
import { AttachmentDrop } from '../components/mail/AttachmentDrop';
import {
  isImeComposing,
  isSendCombo,
  useSendShortcut,
  useWindowSendShortcut,
} from '../components/mail/useSendShortcut';
import { PriorityButton, PriorityIcon } from '../components/mail/MailPriority';
import { AddTagButton, TagChip } from '../components/mail/MailTags';
import { useMailThreadAttrs } from '../hooks/useMailThreadAttrs';
import {
  readBrowserStorage,
  removeBrowserStorage,
  writeBrowserStorage,
} from '../lib/browserStorage';
import {
  MAIL_PRIORITIES,
  priorityOf,
  tagsOf,
  type MailPriority,
} from '../supervisor/mailThreadAttrs';
import type { ComposeSeed } from '../components/mail/ComposeModal';
import { bodyWithAttachments, splitAttachments, type MailAttachment } from '../lib/mailAttachments';
import { clearMailDraft, loadMailDraft, saveMailDraft } from '../lib/mailDrafts';
import { useAgentNames } from '../contexts/AgentNamesContext';
import { Field } from '../components/Field';
import { useNow } from '../contexts/NowContext';
import { useOperatorConfig } from '../contexts/OperatorConfigContext';
import { READ_ONLY_CONTROL_TITLE, ReadOnlyBadge, useReadOnly } from '../contexts/ReadOnlyContext';
import { useViewingAs } from '../contexts/ViewingAsContext';
import { displayLabel } from '../hooks/aliasPriority';
import { useListFilters, type FilterChip } from '../hooks/useListFilters';
import { useGcEventRefresh } from '../hooks/useGcEvents';
import { isMailEvent, LIVE_COALESCE_MS, MAIL_EVENT_PREFIXES } from '../hooks/liveRefresh';
import { mailProject } from '../hooks/projectOf';
import { compareMailKindThenNewest, isClosingMail } from '../lib/mailKind';
import { formatRelative } from '../hooks/time';
import { MAIL, MAIL_FORWARD, MAIL_PRIORITY, MAIL_TAGS } from '../lib/ko/mail';
import {
  DEFAULT_MAIL_HISTORY_LIMIT,
  DEFAULT_MAIL_HISTORY_WINDOW,
  fetchSupervisorMailThread,
  listSupervisorMail,
  MAIL_HISTORY_LIMITS,
  MAIL_HISTORY_WINDOWS,
  mailThreadKey,
  supervisorMailAlias,
  type MailHistoryLimit,
  type MailHistoryWindow,
  type SupervisorMailItem,
} from '../supervisor/mailReads';
import {
  archiveSupervisorMail,
  markSupervisorMailRead,
  markSupervisorMailUnread,
  replySupervisorMail,
} from '../supervisor/mailWrites';
import {
  fetchSupervisorBead,
  findSupervisorThreadCard,
  listSupervisorThreadReportHolders,
  listSupervisorWorkflowSteps,
  type SupervisorBead,
} from '../supervisor/beadReads';
import { ReplyButtons } from '../components/mail/ReplyButtons';
import { RequestReport } from '../components/mail/RequestReport';
import {
  buildMailReport,
  buildRequestReport,
  buildThreadReport,
  choicesFromBody,
  isQuestionSubject,
  isRequestCard,
  pendingQuestion,
  pickThreadReportHolder,
  REQUEST_WORKFLOW_META_KEY,
  type PendingQuestion,
} from '../lib/requestReport';
import { ShortcutKey, sendShortcutLabel } from '../components/mail/ShortcutKey';
import {
  parseReplyButtons,
  REPLY_GATE_META_KEY,
  type ReplyButtons as ReplyButtonSet,
} from '../lib/replyButtons';

/**
 * The thread read keeps archived messages, but an older supervisor (or the
 * list fallback) may still return open messages only. Keep the opened message
 * in the panel, in created order, so the question stays with its replies.
 */
function withOpenedMessage(
  items: ReadonlyArray<SupervisorMailItem>,
  opened: SupervisorMailItem,
): SupervisorMailItem[] {
  if (items.length === 0 || items.some((m) => m.id === opened.id)) return [...items];
  return [...items, opened].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/** Body for a list row: attachment lines dropped, newlines folded so two wrapped lines show as much as possible. */
function mailPreview(body: string): string {
  return splitAttachments(body).text.replace(/\s+/g, ' ').trim();
}

/**
 * One list row per conversation (Gmail's conversation list): the newest mail
 * of each thread among the rows the filters kept stands for the thread.
 */
export function newestPerThread(rows: ReadonlyArray<SupervisorMailItem>): SupervisorMailItem[] {
  const newest = new Map<string, SupervisorMailItem>();
  for (const m of rows) {
    const key = mailThreadKey(m);
    const prev = newest.get(key);
    if (prev === undefined || m.created_at.localeCompare(prev.created_at) > 0) newest.set(key, m);
  }
  return [...newest.values()];
}

// 「안 읽은 메일만」 스위치(ca-a8i4rq C안 · 문구 ca-zhfyql): the read-state filter, shown
// on 받은 메일 only. It rides useListFilters as a chip so search and grouping
// keep working the same way. This browser keeps it (ca-epws0m): a reload, a
// server restart or a visit to another box brings 받은 메일 back with it as set.
//
// `keepId`: the mail open in the side panel. Marking it read (U or the button)
// must not pull its row out of the unread-only list while it is open — the rows
// below would jump up and read as a scroll (ca-e9jtrp). It leaves the list once
// the panel closes.
const UNREAD_CHIP_ID = 'unread';
function unreadChip(keepId: string | null): FilterChip<SupervisorMailItem> {
  return {
    id: UNREAD_CHIP_ID,
    label: MAIL.unreadOnly,
    match: (m) => m.id === keepId || !m.read,
  };
}

// 「답할 메일만」 스위치(ca-zhfyql C안): the old 「답할 메일」 rule as it was before
// ca-a8i4rq removed it — unread mail minus the pool-worker firehose minus mail
// the mailbox owner already answered in its thread (answered_ids). It is not a
// useListFilters chip because chips combine as OR; this one narrows the rows
// before the chips, so with 「안 읽은 메일만」 also on both must hold (AND).
// The mail open in the side panel stays until the panel closes (ca-e9jtrp).
// The question mail of an open human gate (awaiting_ids) stays even when it was
// marked read — an agent's `pc mail read` or a glance must not hide a decision
// the person still owes (ca-wqgjg1). It leaves once the gate is resolved.
function needsReply(
  m: SupervisorMailItem,
  answered: ReadonlySet<string>,
  awaiting: ReadonlySet<string>,
): boolean {
  if (isPoolWorkerSender(m.from) || answered.has(m.id)) return false;
  return !m.read || awaiting.has(m.id);
}

const MAIL_SEARCH_FIELDS = (m: SupervisorMailItem): ReadonlyArray<string | undefined> => [
  m.from,
  m.to,
  m.subject,
  m.rig,
  // First body line only — out-of-scope per bead description to search
  // full bodies; matching the preview keeps parity with what the table
  // already renders.
  m.body.split('\n')[0],
];

/** 왼쪽 메일함(ca-a8i4rq C안): 받은 메일(보관 뺀 전부) · 보관함(읽기만) · 보낸 메일. */
type MailBox = 'inbox' | 'archived' | 'sent';
const MAIL_BOXES: ReadonlyArray<MailBox> = ['inbox', 'archived', 'sent'];
type MailAction = 'archive' | 'read' | 'reply' | 'unread';
/** A write the selection bar runs on the selected conversations. */
type BulkAction = 'archive' | 'read' | 'unread';
const DEEP_LINK_MAIL_HISTORY_LIMIT: MailHistoryLimit = 1000;

export function MailPage() {
  const attention = useAttentionModel();
  const readOnly = useReadOnly();
  const operator = useOperatorConfig();
  const [searchParams] = useSearchParams();
  const selectedMessageParam = normalizeSelectedMessageParam(searchParams.get('message'));
  const {
    viewingAs,
    setAlias,
    resetToOperator,
    aliasBuckets,
    aliasesLoading,
    sessionsUnavailable,
    loadAliases,
  } = useViewingAs();
  const [box, setBox] = useState<MailBox>('inbox');
  // 「답할 메일만」(ca-zhfyql): this browser keeps it across reloads and boxes (ca-epws0m).
  const [answerOnlyOn, setAnswerOnlyOn] = useState(() => readMailSwitch(MAIL_ANSWER_ONLY_KEY));
  const toggleAnswerOnly = useCallback(() => {
    setAnswerOnlyOn((on) => {
      writeMailSwitch(MAIL_ANSWER_ONLY_KEY, !on);
      return !on;
    });
  }, []);
  const archivedBox = box === 'archived';
  const [historyLimit, setHistoryLimit] = useState<MailHistoryLimit>(DEFAULT_MAIL_HISTORY_LIMIT);
  const [historyWindow, setHistoryWindow] = useState<MailHistoryWindow>(
    DEFAULT_MAIL_HISTORY_WINDOW,
  );

  // Lazy alias prefetch — Mail is the only consumer of the dropdown, so
  // non-Mail routes don't pay the cost (code-reviewer HIGH-1). Idempotent
  // on the context side, so re-entries are no-ops.
  useEffect(() => {
    loadAliases();
  }, [loadAliases]);
  const now = useNow();

  const {
    data: mailData,
    loading,
    error: mailError,
    refresh,
  } = useCachedData(
    `mail:${box}:${viewingAs.alias}:${operator.operatorWireAlias}:${historyLimit}:${historyWindow}`,
    () => listSupervisorMail(box, viewingAs.alias, operator, historyLimit, historyWindow, now),
  );
  const items = useMemo(() => mailData?.items ?? [], [mailData]);
  // Agents by name without the pack prefix ("reviewer") in the sender column
  // and thread; a sender session the name book has not seen yet re-reads it.
  const mailIdentities = useMemo(
    () => [...new Set(items.flatMap((m) => [m.from, m.to]))].sort(),
    [items],
  );
  const { party: mailParty } = useAgentNames(mailIdentities);
  // The mailbox this view reads (wire alias), for "unread for me" and the
  // conversation's reply target.
  const owner = useMemo(
    () => supervisorMailAlias(viewingAs.alias, operator),
    [viewingAs.alias, operator],
  );
  const isUnreadForViewer = useCallback(
    (m: SupervisorMailItem) => !m.read && m.archived !== true && m.to.toLowerCase() === owner,
    [owner],
  );
  // One list row per thread: how many mails the thread holds, and whether any
  // mail in it is still unread for the viewer (the row reads bold).
  const threadCountOf = useCallback(
    (m: SupervisorMailItem) => mailData?.thread_counts?.[mailThreadKey(m)] ?? 1,
    [mailData],
  );
  const unreadThreads = useMemo(() => {
    const keys = new Set<string>();
    if (box !== 'inbox') return keys;
    for (const m of items) if (isUnreadForViewer(m)) keys.add(mailThreadKey(m));
    return keys;
  }, [box, isUnreadForViewer, items]);
  // Conversation urgency and topic tags (plasmacity ca-b69dn · 시안4).
  const threadKeysNewestFirst = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of items) {
      const key = mailThreadKey(m);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
    return out;
  }, [items]);
  const threadAttrs = useMailThreadAttrs({ readOnly, threadKeys: threadKeysNewestFirst });
  const attrsOf = useCallback(
    (m: SupervisorMailItem) => threadAttrs.attrs.threads[mailThreadKey(m)],
    [threadAttrs.attrs],
  );
  const [viewMode, setViewModeState] = useState<MailViewMode>(readMailViewMode);
  const setViewMode = useCallback((mode: MailViewMode) => {
    setViewModeState(mode);
    writeBrowserStorage('localStorage', MAIL_VIEW_STORAGE_KEY, mode, 'MailPage');
  }, []);
  // 열어 본 메일 폭(ca-a8i4rq): the divider drags it, this browser keeps it, so
  // the list always shrinks to the same place when a mail opens. null = the
  // default width that grows with the window.
  const [panelWidth, setPanelWidth] = useState<number | null>(readMailPanelWidth);
  const changePanelWidth = useCallback((width: number | null, commit: boolean) => {
    setPanelWidth(width);
    if (!commit) return;
    if (width === null) removeBrowserStorage('localStorage', MAIL_PANEL_WIDTH_KEY, 'MailPage');
    else writeBrowserStorage('localStorage', MAIL_PANEL_WIDTH_KEY, String(width), 'MailPage');
  }, []);
  const [collapsedBands, setCollapsedBands] = useState<ReadonlySet<MailPriority>>(
    () => new Set<MailPriority>(['low']),
  );
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  /** Which urgency menu is open: a row (`row:<thread>`) or the opened mail (`panel`). */
  const [priorityMenu, setPriorityMenu] = useState<string | null>(null);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  /** The row under the mouse — the target of the P / L keys (Linear). */
  const hoveredRowRef = useRef<SupervisorMailItem | null>(null);

  const [error, setError] = useState<string | null>(null);
  // Surface fetch errors from the cached hook through the same state
  // local handlers use, so the existing error banner keeps working.
  useEffect(() => {
    if (mailError) setError(mailError);
  }, [mailError]);

  // The nav badge and this inbox read the same operator mailbox, but each on
  // its own schedule. When the badge already counts a needs-you message this
  // list has not loaded yet (it arrived after the page opened), re-read so the
  // list and the badge never disagree.
  const badgeMailIds = useMemo(
    () =>
      attention.byDomain.mail.items
        .map((item) => /^mail:(.+):unread(?:-stale)?$/.exec(item.id)?.[1])
        .filter((id): id is string => id !== undefined),
    [attention.byDomain.mail.items],
  );
  // One re-read per set of missing ids: a message the list window/limit keeps
  // out would otherwise refresh forever.
  const catchUpAttemptRef = useRef<string>('');
  useEffect(() => {
    if (box !== 'inbox' || !viewingAs.isOperator || loading || mailData === undefined) return;
    const loaded = new Set(items.map((mail) => mail.id));
    const missing = badgeMailIds.filter((id) => !loaded.has(id));
    if (missing.length === 0) return;
    const attempt = missing.sort().join(',');
    if (catchUpAttemptRef.current === attempt) return;
    catchUpAttemptRef.current = attempt;
    void refresh();
  }, [badgeMailIds, box, items, loading, mailData, refresh, viewingAs.isOperator]);

  const [threadFor, setThreadFor] = useState<SupervisorMailItem | null>(null);
  const [threadItems, setThreadItems] = useState<SupervisorMailItem[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const openedMessageParam = useRef<string | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyAttachments, setReplyAttachments] = useState<MailAttachment[]>([]);
  /** The mail whose reply draft is loaded into the box (null before any open). */
  const [replyDraftFor, setReplyDraftFor] = useState<string | null>(null);
  const [actionInFlight, setActionInFlight] = useState<MailAction | null>(null);

  const [composing, setComposing] = useState(false);
  /** 전달로 연 새 메일 창의 원 메일 내용(null = 그냥 새 메일). */
  const [forwardSeed, setForwardSeed] = useState<ComposeSeed | null>(null);

  // Bulk read-state selection (plasmacity-dashboard-mp3g). Lives in component
  // state only; switching mailbox or reading-as identity clears it (different
  // working set). Bulk marks reuse the same per-item supervisor writes the
  // thread modal uses, then refresh() so the needs-you count — and the nav
  // badge, which reads the same selectOperatorActionableUnread — stay in step.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkInFlight, setBulkInFlight] = useState<BulkAction | null>(null);

  // The opened thread, read by the live re-read below through a ref so the
  // stream callback stays the same while mails are opened and closed.
  const threadForRef = useRef<SupervisorMailItem | null>(null);
  threadForRef.current = threadFor;
  /** 옆 창에 열어 둔 메일 — 읽음 처리해도 창을 닫을 때까지 「안 읽은 메일만」·「답할 메일만」 목록에 남긴다(ca-e9jtrp). */
  const openMailId = threadFor?.id ?? null;

  const openSequence = useRef(0);
  const openThread = useCallback(
    async (mail: SupervisorMailItem) => {
      const sequence = ++openSequence.current;
      setThreadFor(mail);
      setThreadItems([]);
      setTagPickerOpen(false);
      setPriorityMenu(null);
      // 실수로 닫았다가 다시 열어도 쓰던 답장이 그대로 보이게.
      const draft = loadMailDraft(`reply:${mail.id}`);
      setReplyBody(draft?.body ?? '');
      setReplyAttachments(draft?.attachments ?? []);
      setReplyDraftFor(mail.id);
      setError(null);
      setThreadLoading(Boolean(mail.thread_id));
      if (!mail.thread_id) return;
      try {
        const data = await fetchSupervisorMailThread(
          mail.thread_id,
          viewingAs.alias,
          operator,
          historyLimit,
        );
        if (sequence === openSequence.current) setThreadItems(data.items);
      } catch (err) {
        if (sequence === openSequence.current)
          setError(err instanceof Error ? err.message : MAIL.threadFailed);
      } finally {
        if (sequence === openSequence.current) setThreadLoading(false);
      }
    },
    [historyLimit, viewingAs.alias, operator],
  );

  // A ?message= link opens that mail beside 받은 메일. Mail that is not in this
  // box (sent mail, another mailbox's mail, archived mail) is looked up once
  // across every mailbox, then the archive, and opened the same way.
  const deepLinkLookup = useRef<string | null>(null);
  useEffect(() => {
    if (selectedMessageParam === null) {
      openedMessageParam.current = null;
      deepLinkLookup.current = null;
      return;
    }
    if (openedMessageParam.current === selectedMessageParam) return;
    const selectedMessage = items.find((mail) => mail.id === selectedMessageParam);
    if (selectedMessage !== undefined) {
      openedMessageParam.current = selectedMessageParam;
      void openThread(selectedMessage);
      return;
    }
    if (loading || mailData === undefined || deepLinkLookup.current === selectedMessageParam)
      return;
    const wanted = selectedMessageParam;
    deepLinkLookup.current = wanted;
    void (async () => {
      for (const where of ['all', 'archived'] as const) {
        try {
          const list = await listSupervisorMail(
            where,
            viewingAs.alias,
            operator,
            DEEP_LINK_MAIL_HISTORY_LIMIT,
          );
          const found = list.items.find((mail) => mail.id === wanted);
          if (found === undefined) continue;
          if (openedMessageParam.current === wanted) return;
          openedMessageParam.current = wanted;
          void openThread(found);
          return;
        } catch {
          // Try the next place; a link that resolves nowhere just leaves the list.
        }
      }
    })();
  }, [items, loading, mailData, openThread, operator, selectedMessageParam, viewingAs.alias]);

  // Live: a mail.* event (sent, replied, read, archived, deleted) or a bead.*
  // event on a message bead re-reads the list — and with it the needs-you
  // count — and the opened thread. The thread is re-read in place: no loading
  // swap, no reply reset, so the side panel keeps its scroll and the reply
  // being typed. The header badge follows through its own subscription
  // (attention/liveContributors).
  const refreshOpenThread = useCallback(async () => {
    const message = threadForRef.current;
    if (message === null || !message.thread_id) return;
    try {
      const data = await fetchSupervisorMailThread(
        message.thread_id,
        viewingAs.alias,
        operator,
        historyLimit,
      );
      // The operator may have opened another mail while this read was out.
      if (threadForRef.current?.id !== message.id) return;
      setThreadItems(withOpenedMessage(data.items, message));
    } catch {
      // A failed background re-read keeps what is shown; the next event or the
      // refresh button tries again.
    }
  }, [historyLimit, viewingAs.alias, operator]);
  const sseState = useGcEventRefresh(
    MAIL_EVENT_PREFIXES,
    () => {
      void refresh();
      void refreshOpenThread();
    },
    { matches: isMailEvent, coalesceMs: LIVE_COALESCE_MS.quick },
  );

  // Carry a re-read's read state onto the opened mail, so its read/unread
  // button follows a mark made elsewhere (another tab, an agent, the CLI).
  useEffect(() => {
    const current = threadForRef.current;
    if (current === null) return;
    const fresh = items.find((mail) => mail.id === current.id);
    if (fresh !== undefined && fresh.read !== current.read) {
      setThreadFor((prev) => (prev?.id === fresh.id ? { ...prev, read: fresh.read } : prev));
    }
  }, [items]);

  // The conversation's open card and reply target. The reply goes to the
  // newest mail from the other side (Gmail replies to the last message), so a
  // thread whose newest mail is the operator's own still answers the agent.
  const [threadCard, setThreadCard] = useState<SupervisorBead | null>(null);
  const openThreadId = threadFor?.thread_id ?? '';
  useEffect(() => {
    setThreadCard(null);
    if (openThreadId === '') return;
    const ctl = new AbortController();
    findSupervisorThreadCard(openThreadId, ctl.signal)
      .then((card) => {
        if (!ctl.signal.aborted) setThreadCard(card);
      })
      .catch(() => {
        // No card line when the lookup fails; the thread itself still shows.
      });
    return () => ctl.abort();
  }, [openThreadId]);
  // 요청마다 보고서 한 편(2026-12-21 안 2 · ca-fhac1n): 스레드가 요청 카드에 딸렸으면 그 순서표의
  // 단계 카드를 읽어 조사·결정·결과물을 채운다. 못 읽으면 요청 카드만으로 그린다.
  const reportCard = isRequestCard(threadCard) ? threadCard : null;
  const reportWorkflow = reportCard?.metadata?.[REQUEST_WORKFLOW_META_KEY]?.trim() ?? '';
  const [reportSteps, setReportSteps] = useState<SupervisorBead[]>([]);
  useEffect(() => {
    setReportSteps([]);
    if (reportWorkflow === '') return;
    const ctl = new AbortController();
    listSupervisorWorkflowSteps(reportWorkflow, ctl.signal)
      .then((steps) => {
        if (!ctl.signal.aborted) setReportSteps(steps);
      })
      .catch(() => {
        // 단계 카드를 못 읽으면 요청 카드에 적힌 것만 보인다.
      });
    return () => ctl.abort();
  }, [reportWorkflow]);
  // 카드에 안 묶인 대화의 보고서(2026-12-21 훈기님 B안 · ca-nt6s46): mayor 가 답할 때 쓴 보고서는 그 스레드의
  // 보고서 메일(report.thread=<스레드>)에 판으로 있다. 요청 카드에 묶인 대화는 요청 보고서가 먼저라 읽지 않는다.
  // 메일이 새로 오면(답장 = 새 판) 다시 읽되, 읽는 동안 앞 판을 지우지 않는다(깜빡임 없음).
  const [threadReport, setThreadReport] = useState<{
    threadId: string;
    holder: SupervisorBead;
  } | null>(null);
  const threadMailCount = threadItems.length;
  useEffect(() => {
    if (openThreadId === '' || reportCard !== null) {
      setThreadReport(null);
      return;
    }
    const ctl = new AbortController();
    listSupervisorThreadReportHolders(openThreadId, ctl.signal)
      .then((beads) => {
        if (ctl.signal.aborted) return;
        const holder = pickThreadReportHolder(beads);
        setThreadReport(holder === null ? null : { threadId: openThreadId, holder });
      })
      .catch(() => {
        // 못 읽으면 지금 보이는 것을 그대로 둔다(다음 메일 사건에 다시).
      });
    return () => ctl.abort();
  }, [openThreadId, reportCard, threadMailCount]);
  const replyTarget = useMemo<SupervisorMailItem | null>(() => {
    if (threadFor === null) return null;
    for (let i = threadItems.length - 1; i >= 0; i--) {
      const m = threadItems[i];
      if (m !== undefined && m.from.toLowerCase() !== owner && m.archived !== true) return m;
    }
    return threadFor;
  }, [owner, threadFor, threadItems]);
  // 결정 메일 답 버튼(2026-12-18 B안 · ca-7hno9): 답할 메일 bead 의 reply.buttons(묻는 담당이 적은 선택지)를
  // 그대로 버튼으로 — 메일 글에서 짐작하지 않는다. 그 질문의 사람 관문(reply.gate)이 닫혔으면 보이지 않는다.
  const [replyButtons, setReplyButtons] = useState<ReplyButtonSet | null>(null);
  const replyTargetId = replyTarget?.id ?? '';
  useEffect(() => {
    setReplyButtons(null);
    if (replyTargetId === '' || !viewingAs.isOperator) return;
    let cancelled = false;
    void (async () => {
      try {
        const bead = await fetchSupervisorBead(replyTargetId);
        const buttons = parseReplyButtons(bead.metadata);
        if (buttons === null || cancelled) return;
        const gateId = bead.metadata?.[REPLY_GATE_META_KEY]?.trim() ?? '';
        if (gateId !== '') {
          const gate = await fetchSupervisorBead(gateId);
          if (gate.status === 'closed') return;
        }
        if (!cancelled) setReplyButtons(buttons);
      } catch {
        // 버튼을 못 읽으면 지금처럼 글로 답장한다.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [replyTargetId, viewingAs.isOperator]);
  // 지금 정할 것(2026-12-21 A안 · ca-brxoax): 답 버튼이 있는(관문이 열린) 질문, 없으면 아직 답하지 않은 마지막 [결정]·[질문] 메일.
  // 고를 안은 답 버튼의 안(없으면 메일 글의 「A. …」 줄)을 글로, 그림은 그 질문 메일에 붙은 것을 그대로.
  const pending = useMemo<PendingQuestion | null>(() => {
    if (replyTarget === null) return null;
    let mail: SupervisorMailItem | null = null;
    if (replyButtons !== null) mail = replyTarget;
    else {
      const newest = threadItems[threadItems.length - 1];
      if (
        newest !== undefined &&
        newest.from.toLowerCase() !== owner &&
        isQuestionSubject(newest.subject)
      ) {
        mail = newest;
      }
    }
    if (mail === null) return null;
    const fromButtons = (replyButtons?.choices ?? []).map((c) => ({
      name: c.label,
      text: c.note,
      recommended: c.recommended,
    }));
    return {
      question: pendingQuestion(mail.subject),
      choices: fromButtons.length > 0 ? fromButtons : choicesFromBody(mail.body),
      images: splitAttachments(mail.body).images.map((i) => i.path),
    };
  }, [owner, replyButtons, replyTarget, threadItems]);
  // 요청 카드에 딸린 스레드는 그 요청의 보고서 한 장. 카드에 안 묶인 결정·질문 메일(mayor 가 묻는 것 등)도
  // 같은 보고서 모양(지금 정할 것 칸 하나 + 메일 목록) — 답할 것이 없는 메일은 지금처럼 메일 그대로.
  // mayor 가 쓴 보고서가 있으면 그 대화의 보고서 한 장(카드가 묶였어도 요청 카드가 아니면 · ca-nt6s46).
  const report = useMemo(() => {
    if (reportCard !== null) return buildRequestReport(reportCard, reportSteps, pending);
    if (threadReport !== null && threadReport.threadId === openThreadId) {
      const built = buildThreadReport(
        threadReport.holder,
        threadItems[0]?.subject ?? threadFor?.subject ?? '',
        pending,
      );
      if (built !== null) return built;
    }
    if (threadCard !== null) return null;
    return buildMailReport(threadItems, pending);
  }, [
    openThreadId,
    pending,
    reportCard,
    reportSteps,
    threadCard,
    threadFor,
    threadItems,
    threadReport,
  ]);
  /** Mail in the open thread still unread in the viewer's mailbox (the opened one included). */
  const unreadInThread = useCallback(
    (message: SupervisorMailItem): SupervisorMailItem[] => {
      const seen = new Set<string>();
      const out: SupervisorMailItem[] = [];
      for (const m of [message, ...threadItems]) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        if (m.archived === true || m.read) continue;
        if (m.id === message.id || m.to.toLowerCase() === owner) out.push(m);
      }
      return out;
    },
    [owner, threadItems],
  );

  const runMailAction = useCallback(
    async (action: MailAction, buttonReply?: string) => {
      const message = threadFor;
      if (message === null) return;
      // Defense-in-depth: the disabled buttons already block this, but a
      // keyboard/programmatic path must never reach a write the server 405s.
      if (readOnly) return;
      setActionInFlight(action);
      setError(null);
      try {
        if (action === 'read') {
          // The open row stands for the conversation: mark all of it read.
          await Promise.all(unreadInThread(message).map((m) => markSupervisorMailRead(m)));
          setThreadFor({ ...message, read: true });
        } else if (action === 'unread') {
          await markSupervisorMailUnread(message);
          setThreadFor({ ...message, read: false });
        } else if (action === 'archive') {
          // Archive the conversation's mail in the viewer's mailbox only — never
          // the agent's own (unread) mail in the same thread.
          const seen = new Set<string>();
          const targets = [message, ...threadItems].filter((m) => {
            if (seen.has(m.id) || m.archived === true) return false;
            seen.add(m.id);
            return m.id === message.id || m.to.toLowerCase() === owner;
          });
          await Promise.all(targets.map((m) => archiveSupervisorMail(m)));
          setThreadFor(null);
          setThreadItems([]);
        } else {
          // 답 버튼이면 그 글자 그대로(쓰던 답장은 건드리지 않음), 아니면 답장 칸의 글.
          const body =
            buttonReply !== undefined
              ? buttonReply.trim()
              : bodyWithAttachments(replyBody.trim(), replyAttachments).trim();
          if (body.length === 0) return;
          // notify: like `pc mail reply --notify`, the agent that asked gets its
          // turn (a managed wake when it is not running) instead of waiting for
          // its next unrelated wake-up to see the answer.
          await replySupervisorMail(
            replyTarget ?? message,
            { body, notify: true },
            operator.operatorWireAlias,
          );
          if (buttonReply === undefined) {
            clearMailDraft(`reply:${message.id}`);
            setReplyBody('');
            setReplyAttachments([]);
          }
          // Answered mail leaves the default "to answer" view: mark the
          // conversation read (Gas City mail: archive closes a message for good;
          // to clear what you have read, mark it read). The reply already
          // went out, so a failed mark is reported on its own.
          let marked = true;
          try {
            await Promise.all(unreadInThread(message).map((m) => markSupervisorMailRead(m)));
          } catch (err) {
            marked = false;
            setThreadFor({ ...message, read: false });
            setError(formatApiError(err, MAIL.replyMarkReadFailed));
          }
          if (marked) {
            // 답장을 보냈으면 메일 목록으로 돌아간다(옆 창을 닫는다).
            setThreadFor(null);
            setThreadItems([]);
          } else if (message.thread_id) {
            const data = await fetchSupervisorMailThread(
              message.thread_id,
              viewingAs.alias,
              operator,
              historyLimit,
            );
            setThreadItems(withOpenedMessage(data.items, message));
          }
        }
        await refresh();
      } catch (err) {
        setError(formatApiError(err, MAIL.actionFailed(action)));
      } finally {
        setActionInFlight(null);
      }
    },
    [
      historyLimit,
      readOnly,
      refresh,
      replyAttachments,
      replyBody,
      replyTarget,
      threadFor,
      threadItems,
      unreadInThread,
      viewingAs.alias,
      operator,
      owner,
    ],
  );

  // 쓰는 대로 이 브라우저에 보존(메일마다 따로). 보내면 지운다.
  useEffect(() => {
    if (replyDraftFor === null) return;
    saveMailDraft(`reply:${replyDraftFor}`, { body: replyBody, attachments: replyAttachments });
  }, [replyDraftFor, replyBody, replyAttachments]);

  const { setPriority } = threadAttrs;
  const columns = useMemo<ReadonlyArray<TableColumn<SupervisorMailItem>>>(
    () => [
      {
        // 긴급도 아이콘(시안4): 누르면 메뉴, 줄을 가리킨 채 P를 눌러도 열린다.
        key: 'priority',
        label: '',
        sortable: true,
        sortValue: (r) => String(MAIL_PRIORITIES.indexOf(priorityOf(attrsOf(r)))),
        className: 'w-8',
        render: (r) => {
          const key = mailThreadKey(r);
          return (
            <PriorityButton
              priority={priorityOf(attrsOf(r))}
              threadCount={threadCountOf(r)}
              open={priorityMenu === `row:${key}`}
              onOpenChange={(open) => setPriorityMenu(open ? `row:${key}` : null)}
              onPick={(p) => void setPriority(key, p, threadCountOf(r))}
              disabled={readOnly}
            />
          );
        },
      },
      {
        key: 'from',
        label: MAIL.colFrom,
        sortable: true,
        sortValue: (r) => mailParty(r.from).label,
        render: (r) => {
          const n = threadCountOf(r);
          return (
            // 긴 담당 이름은 말줄임(마우스를 올리면 전체 이름) — 폭을 좁혀도 제목 칸이 남게(ca-a8i4rq).
            <span className="flex max-w-[10rem] items-baseline whitespace-nowrap">
              <MailPartyName raw={r.from} className="min-w-0 truncate text-fg-muted" />
              {n > 1 && (
                <span
                  className="ml-1.5 tnum text-label text-fg-faint"
                  title={MAIL.threadCount(n)}
                  aria-label={MAIL.threadCount(n)}
                >
                  {n}
                </span>
              )}
            </span>
          );
        },
        className: 'w-36 whitespace-nowrap',
      },
      {
        key: 'subject',
        label: MAIL.colSubject,
        sortable: true,
        sortValue: (r) => r.subject,
        // w-full: in the auto-layout table the subject + preview column takes
        // every pixel the fixed sender/time columns leave, so a wide window
        // shows a longer preview instead of empty space.
        className: 'w-full',
        render: (r) => (
          <div className="min-w-0">
            <p
              className={`line-clamp-2 [overflow-wrap:anywhere] ${unreadThreads.has(mailThreadKey(r)) ? 'text-fg font-medium' : 'text-fg-muted'}`}
            >
              {r.archived === true && (
                <span className="mr-2 inline-block rounded-sm border border-rule px-1 text-label text-fg-faint">
                  {MAIL.archivedBadge}
                </span>
              )}
              {r.subject}
            </p>
            <p className="text-label text-fg-faint mt-1 line-clamp-2 [overflow-wrap:anywhere]">
              {mailPreview(r.body)}
            </p>
            {tagsOf(attrsOf(r)).length > 0 && (
              // 주제 태그: 누르면 그 태그 메일만 남는다(긴급도 묶음은 그대로).
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {tagsOf(attrsOf(r)).map((t) => (
                  <TagChip
                    key={t}
                    tag={t}
                    auto={(attrsOf(r)?.auto_tags ?? []).includes(t)}
                    active={tagFilter?.toLowerCase() === t.toLowerCase()}
                    onClick={() =>
                      setTagFilter((cur) => (cur?.toLowerCase() === t.toLowerCase() ? null : t))
                    }
                  />
                ))}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'created_at',
        label: MAIL.colWhen,
        sortable: true,
        sortValue: (r) => r.created_at,
        // 「시간」 머리를 처음 누르면 최신이 위인 순수 시간순(머리말 종류 순서를 끔).
        firstSortDir: 'desc',
        render: (r) => (
          <span className="tnum text-fg-muted">{formatRelative(r.created_at, now)}</span>
        ),
        className: 'w-24 whitespace-nowrap',
        align: 'right',
      },
    ],
    [
      attrsOf,
      mailParty,
      now,
      priorityMenu,
      readOnly,
      setPriority,
      tagFilter,
      threadCountOf,
      unreadThreads,
    ],
  );

  const aliasLabel = useMemo(
    () => displayLabel(viewingAs.alias, operator.operatorAlias),
    [viewingAs.alias, operator.operatorAlias],
  );

  // 받은 메일의 안 읽음 개수(ca-a8i4rq): the operator's is the same
  // selectOperatorActionableUnread the Mail nav badge counts over the same
  // inbox, so the summary line, the 받은 메일 number and the badge agree.
  const inboxUnread = useMemo(() => {
    if (box !== 'inbox') return 0;
    return viewingAs.isOperator
      ? selectOperatorActionableUnread(items).length
      : items.filter((m) => !m.read).length;
  }, [box, items, viewingAs.isOperator]);
  // The number beside 받은 메일 in the box list. While another box is open the
  // operator's still comes from the badge; another mailbox's is only known on
  // 받은 메일.
  const inboxUnreadCount = useMemo<number | null>(() => {
    if (box === 'inbox') return inboxUnread;
    return viewingAs.isOperator ? new Set(badgeMailIds).size : null;
  }, [badgeMailIds, box, inboxUnread, viewingAs.isOperator]);

  const synopsis = useMemo(() => {
    if (items.length === 0) return MAIL.synopsisEmpty(box, aliasLabel);
    if (box === 'inbox') {
      return inboxUnread > 0 ? MAIL.synopsisInboxUnread(inboxUnread) : MAIL.synopsisInboxNoneUnread;
    }
    return MAIL.synopsisCount(box, items.length);
  }, [box, items.length, aliasLabel, inboxUnread]);

  // 「답할 메일만」(ca-zhfyql C안): narrows the rows before search and chips (AND).
  const answerOnly = box === 'inbox' && answerOnlyOn;
  const answered = useMemo<ReadonlySet<string>>(
    () => new Set(mailData?.answered_ids ?? []),
    [mailData],
  );
  const awaiting = useMemo<ReadonlySet<string>>(
    () => new Set(mailData?.awaiting_ids ?? []),
    [mailData],
  );
  const answerRows = useMemo(
    () =>
      answerOnly
        ? items.filter((m) => m.id === openMailId || needsReply(m, answered, awaiting))
        : items,
    [answerOnly, answered, awaiting, items, openMailId],
  );

  const mailChips = useMemo<ReadonlyArray<FilterChip<SupervisorMailItem>>>(
    () => [unreadChip(openMailId)],
    [openMailId],
  );
  // 받은 메일 opens with 「안 읽은 메일만」 as this browser last left it (ca-epws0m).
  // Read once per box: the hook re-seeds the chips (and clears the search)
  // whenever this list changes, so flipping the switch must not change it.
  const initialMailChips = useMemo<ReadonlyArray<string>>(
    () => (box === 'inbox' && readMailSwitch(MAIL_UNREAD_ONLY_KEY) ? [UNREAD_CHIP_ID] : []),
    [box],
  );

  // Mail view key includes box so collapsed-project state is independent
  // between boxes (different mental models). 받은 메일 opens with 「안 읽은 메일만」
  // and 「답할 메일만」 as last set in this browser; the switches narrow on demand.
  // Search also matches the shown sender / recipient ("reviewer", "나") and
  // the full name behind it ("inbox.reviewer").
  const mailSearchOf = useCallback(
    (m: SupervisorMailItem) => [
      ...MAIL_SEARCH_FIELDS(m),
      ...[m.from, m.to].flatMap((raw) => {
        const party = mailParty(raw);
        return [party.label, party.title];
      }),
    ],
    [mailParty],
  );
  const filters = useListFilters<SupervisorMailItem>({
    viewKey: `mail:${box}`,
    rows: answerRows,
    projectOf: mailProject,
    searchOf: mailSearchOf,
    chips: mailChips,
    initialActiveChipIds: initialMailChips,
  });
  const { activeChipIds, toggleChip } = filters;
  const unreadOnly = box === 'inbox' && activeChipIds.has(UNREAD_CHIP_ID);
  const toggleUnreadOnly = useCallback(() => {
    writeMailSwitch(MAIL_UNREAD_ONLY_KEY, !unreadOnly);
    toggleChip(UNREAD_CHIP_ID);
  }, [toggleChip, unreadOnly]);

  // One row per conversation: the newest kept mail of each thread stands for it.
  // A tag filter keeps the conversations carrying that tag.
  const hasTagFilter = useCallback(
    (m: SupervisorMailItem) =>
      tagFilter === null ||
      tagsOf(attrsOf(m)).some((t) => t.toLowerCase() === tagFilter.toLowerCase()),
    [attrsOf, tagFilter],
  );
  const projectGroups = useMemo(
    () =>
      filters.groups
        .map((g) => {
          const rows = newestPerThread(g.rows).filter(hasTagFilter);
          return { ...g, rows, totalInProject: rows.length };
        })
        .filter((g) => tagFilter === null || g.rows.length > 0),
    [filters.groups, hasTagFilter, tagFilter],
  );
  // 긴급도로 묶기(default): one band per level, top to bottom, empty bands hidden,
  // 낮음 folded at first. 시간순 keeps the plain list.
  // Inside a band the default order is subject kind → time (ca-q7a44b A안):
  // [결정]·[판단 요청] → [질문] → [문제 발견] → [조사 결과] → 그 밖 → [완료], newest first
  // within a kind. Clicking a column header (「시간」 etc.) replaces it with that sort.
  const threadGroups = useMemo(() => {
    if (viewMode === 'time') return projectGroups;
    const rows = projectGroups.flatMap((g) => g.rows);
    return MAIL_PRIORITIES.map((p) => {
      const bandRows = rows
        .filter((r) => priorityOf(attrsOf(r)) === p)
        .sort(compareMailKindThenNewest);
      return {
        project: MAIL_PRIORITY.band(p),
        projectKey: `priority:${p}`,
        rows: bandRows,
        totalInProject: bandRows.length,
        collapsed: collapsedBands.has(p),
        collapsible: true,
        icon: <PriorityIcon priority={p} />,
      };
    }).filter((g) => g.rows.length > 0);
  }, [attrsOf, collapsedBands, projectGroups, viewMode]);
  const toggleGroup = useCallback(
    (key: string) => {
      const band = /^priority:(.+)$/.exec(key)?.[1] as MailPriority | undefined;
      if (band === undefined) {
        filters.toggleProject(key);
        return;
      }
      setCollapsedBands((prev) => {
        const next = new Set(prev);
        if (next.has(band)) next.delete(band);
        else next.add(band);
        return next;
      });
    },
    [filters],
  );

  // Bulk read-state marks are offered on 받은 메일 only: sent mail has no
  // read-state to manage and the archive is read-only.
  const selectable = box === 'inbox';
  const visibleRows = useMemo(() => threadGroups.flatMap((g) => g.rows), [threadGroups]);
  const selectedCount = useMemo(
    () => visibleRows.reduce((n, r) => (selectedIds.has(r.id) ? n + 1 : n), 0),
    [visibleRows, selectedIds],
  );
  const allSelected = visibleRows.length > 0 && selectedCount === visibleRows.length;
  // 끝 메일만 고르기(ca-9tahz5 B안): a row stands for its conversation by its
  // newest kept mail, so a thread counts when that mail is [완료]·[닫음].
  const closingRows = useMemo(
    () => visibleRows.filter((r) => isClosingMail(r.subject)),
    [visibleRows],
  );

  useEffect(() => {
    setSelectedIds(new Set<string>());
  }, [box, viewingAs.alias]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds(allSelected ? new Set<string>() : new Set(visibleRows.map((r) => r.id)));
  }, [allSelected, visibleRows]);

  // Checked when the selection is exactly the closing rows — same rule as
  // 모두 고르기: on picks them, off clears the selection (ca-cg84hm).
  const closingSelected =
    closingRows.length > 0 &&
    selectedCount === closingRows.length &&
    closingRows.every((r) => selectedIds.has(r.id));
  const toggleSelectClosing = useCallback(() => {
    setSelectedIds(closingSelected ? new Set<string>() : new Set(closingRows.map((r) => r.id)));
  }, [closingSelected, closingRows]);

  /**
   * The viewer's mail in the selected conversations: a row is a conversation,
   * so its other mail in the viewer's mailbox goes with it (never another
   * mailbox's mail in the same thread).
   */
  const selectedThreadMail = useCallback((): SupervisorMailItem[] => {
    const selectedThreads = new Set(
      visibleRows.filter((r) => selectedIds.has(r.id)).map((r) => mailThreadKey(r)),
    );
    return items.filter(
      (m) =>
        selectedThreads.has(mailThreadKey(m)) &&
        m.archived !== true &&
        (m.to.toLowerCase() === owner || selectedIds.has(m.id)),
    );
  }, [items, owner, selectedIds, visibleRows]);

  const runBulkMark = useCallback(
    async (read: boolean) => {
      if (readOnly) return;
      // Only write mail whose state actually changes — never re-mark
      // (DESIGN.md: no second mark).
      const targets = selectedThreadMail().filter((m) => m.read !== read);
      if (targets.length === 0) return;
      setBulkInFlight(read ? 'read' : 'unread');
      setError(null);
      try {
        await Promise.all(
          targets.map((m) => (read ? markSupervisorMailRead(m) : markSupervisorMailUnread(m))),
        );
        setSelectedIds(new Set<string>());
      } catch (err) {
        setError(formatApiError(err, MAIL.bulkFailed(read)));
      } finally {
        setBulkInFlight(null);
        // Re-read so the table, the needs-you synopsis, and the nav badge all
        // reflect server truth — even when a subset of the writes failed.
        await refresh();
      }
    },
    [readOnly, refresh, selectedThreadMail],
  );

  // 묶어서 보관(ca-9tahz5 B안): archive closes mail for good (Gas City mail),
  // so the bar asks once more before this runs.
  const runBulkArchive = useCallback(async () => {
    if (readOnly) return;
    const targets = selectedThreadMail();
    if (targets.length === 0) return;
    setBulkInFlight('archive');
    setError(null);
    try {
      await Promise.all(targets.map((m) => archiveSupervisorMail(m)));
      setSelectedIds(new Set<string>());
      // An archived conversation open in the side panel leaves with it.
      if (threadFor !== null && targets.some((m) => m.id === threadFor.id)) {
        setThreadFor(null);
        setThreadItems([]);
      }
    } catch (err) {
      setError(formatApiError(err, MAIL.bulkArchiveFailed));
    } finally {
      setBulkInFlight(null);
      await refresh();
    }
  }, [readOnly, refresh, selectedThreadMail, threadFor]);

  const selectColumn = useMemo<TableColumn<SupervisorMailItem>>(
    () => ({
      key: '__select',
      label: '',
      className: 'w-8',
      render: (r) => (
        <input
          type="checkbox"
          className="h-3.5 w-3.5 translate-y-[2px] cursor-pointer accent-fg focus-mark"
          checked={selectedIds.has(r.id)}
          onChange={() => toggleSelect(r.id)}
          onClick={(e) => e.stopPropagation()}
          aria-label={MAIL.selectMail(r.subject)}
        />
      ),
    }),
    [selectedIds, toggleSelect],
  );
  const tableColumns = selectable ? [selectColumn, ...columns] : columns;
  // plasmacity-dashboard-s464: mail is not an alert by default. We keep the
  // data-attention-severity attribute (so the home-alerts panel and
  // keyboard nav still see flagged rows), but DO NOT paint the warn/accent
  // background tint that made unread mail read as "slightly red". Mail rows
  // render in the neutral foreground; severity is exposed for tooling only.
  const rowProps = useMemo(
    () => (mail: SupervisorMailItem) => ({
      ...attentionDataProps(resourceAttentionSeverity(attention, 'mail', mail.id)),
      onMouseEnter: () => {
        hoveredRowRef.current = mail;
      },
      onMouseLeave: () => {
        if (hoveredRowRef.current?.id === mail.id) hoveredRowRef.current = null;
      },
    }),
    [attention],
  );
  const mailSeverity = useCallback(
    (mail: SupervisorMailItem) => resourceAttentionSeverity(attention, 'mail', mail.id),
    [attention],
  );

  const replyDisabled =
    readOnly ||
    threadFor === null ||
    (replyBody.trim().length === 0 && replyAttachments.length === 0) ||
    actionInFlight !== null ||
    !viewingAs.isOperator;
  const composeDisabled = readOnly || !viewingAs.isOperator;

  // 단축키 C: 새 메일 쓰기(Linear처럼). 글을 쓰는 칸 안이거나 새 메일 창이 이미 열려 있으면 그냥 글자로 둔다.
  useEffect(() => {
    if (composing || composeDisabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isComposeShortcut(e)) return;
      e.preventDefault();
      setComposing(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [composing, composeDisabled]);

  // 단축키 U: 열어 둔 메일을 읽음 ↔ 안 읽음(Linear처럼 · ca-ksryp). 「읽음 표시」 버튼과 같은 일을 한다.
  // 글을 쓰는 칸 안이거나 새 메일 창이 열려 있거나 이미 처리 중이면 하지 않는다.
  useEffect(() => {
    if (threadFor === null || composing || readOnly || archivedBox || actionInFlight !== null)
      return;
    const action: MailAction = threadFor.read ? 'unread' : 'read';
    const onKey = (e: KeyboardEvent) => {
      if (!isMarkReadShortcut(e)) return;
      e.preventDefault();
      void runMailAction(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [threadFor, composing, readOnly, archivedBox, actionInFlight, runMailAction]);

  // 단축키 A: 열어 둔 메일을 보관(ca-qtnkng). 「보관」 버튼과 같은 일을 한다 — 버튼처럼 묻지 않고 바로 보관한다.
  // U와 같은 때에만 듣는다: 글을 쓰는 칸 안 · 새 메일 창 · 보관함 · 읽기 전용 · 처리 중이면 하지 않는다.
  useEffect(() => {
    if (threadFor === null || composing || readOnly || archivedBox || actionInFlight !== null)
      return;
    const onKey = (e: KeyboardEvent) => {
      if (!isArchiveShortcut(e)) return;
      e.preventDefault();
      void runMailAction('archive');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [threadFor, composing, readOnly, archivedBox, actionInFlight, runMailAction]);

  const replySendKeys = useSendShortcut(() => {
    if (!replyDisabled) void runMailAction('reply');
  });
  // 메일을 열어 둔 동안은 커서가 답장 칸 밖(사진 첨부 버튼·메일 본문 등)에 있어도 쓴 답장을 Cmd+Enter로 보낸다(ca-0gata1).
  // 새 메일·전달 창이 떠 있으면 그 창이 받는다(답장을 대신 보내지 않는다).
  useWindowSendShortcut(threadFor !== null && !composing, () => {
    if (!replyDisabled) void runMailAction('reply');
  });

  // 단축키(Linear처럼): P 긴급도 메뉴 · L 태그 고르기 — 가리킨 줄, 없으면 열어 둔 메일.
  // ⌘Z(윈도 Ctrl+Z): 방금 바꾼 긴급도 되돌리기(안내가 떠 있을 때만).
  const { undo: priorityUndo, undoPriority } = threadAttrs;
  useEffect(() => {
    if (composing) return;
    const onKey = (e: KeyboardEvent) => {
      if (priorityUndo !== null && isUndoShortcut(e)) {
        e.preventDefault();
        void undoPriority();
        return;
      }
      if (readOnly) return;
      const which = plainLetterShortcut(e, ['P', 'L']);
      if (which === null) return;
      const row = hoveredRowRef.current;
      const target = row ?? threadFor;
      if (target === null) return;
      e.preventDefault();
      if (which === 'P') {
        setTagPickerOpen(false);
        setPriorityMenu(row !== null ? `row:${mailThreadKey(row)}` : 'panel');
        return;
      }
      setPriorityMenu(null);
      if (threadFor?.id !== target.id) void openThread(target);
      setTagPickerOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [composing, openThread, priorityUndo, readOnly, threadFor, undoPriority]);

  // 보기: 긴급도로 묶기(기본) / 시간순 — 기간·개수 옆에 둔다.
  const viewSelect = (
    <label className="flex items-baseline gap-2 text-label uppercase tracking-wider text-fg-muted">
      <span>{MAIL_PRIORITY.view}</span>
      <select
        aria-label={MAIL_PRIORITY.view}
        value={viewMode}
        onChange={(e) => setViewMode(e.target.value === 'time' ? 'time' : 'priority')}
        className="bg-transparent border border-rule rounded-sm px-2 py-1 text-label tracking-wider text-fg-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40"
      >
        <option value="priority">{MAIL_PRIORITY.viewByPriority}</option>
        <option value="time">{MAIL_PRIORITY.viewByTime}</option>
      </select>
    </label>
  );
  // 걸린 태그 거르기(시안4 ⑧): ×로 푼다.
  const tagFilterChip =
    tagFilter === null ? null : (
      <span className="inline-flex items-center gap-2 text-label text-fg-muted">
        <span className="uppercase tracking-wider">{MAIL_TAGS.filter}</span>
        <TagChip
          tag={tagFilter}
          active
          removeLabel={MAIL_TAGS.clearFilter}
          onRemove={() => setTagFilter(null)}
        />
      </span>
    );

  // 답장 칸: 대화 보기에서는 맨 위 최신 메일 바로 밑에 놓인다(ThreadConversation replySlot).
  const replyBox = (
    <>
      {replyButtons !== null && viewingAs.isOperator && (
        <ReplyButtons
          buttons={replyButtons}
          resetKey={replyTargetId}
          disabled={readOnly || actionInFlight !== null}
          sending={actionInFlight === 'reply'}
          onSend={(reply) => void runMailAction('reply', reply)}
        />
      )}
      <AttachmentDrop
        attachments={replyAttachments}
        onChange={setReplyAttachments}
        disabled={readOnly || !viewingAs.isOperator}
      >
        <Field label={MAIL.reply} variant="form">
          <textarea
            value={replyBody}
            onChange={(e) => setReplyBody(e.target.value)}
            // 단축키 Cmd+Enter(윈도는 Ctrl+Enter): 답장 보내기. 한글을 치다 바로 눌러도
            // 마지막 글자 조합이 끝나면 보낸다(ca-6q7js).
            {...replySendKeys}
            rows={5}
            maxLength={16 * 1024}
            title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
            disabled={readOnly || !viewingAs.isOperator}
            className="w-full bg-surface-tint border border-rule rounded-sm px-3 py-2 text-body text-fg focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40 resize-y disabled:opacity-50"
          />
        </Field>
      </AttachmentDrop>
      <div className="flex justify-end">
        <Button
          tone="accent"
          size="sm"
          title={readOnly ? READ_ONLY_CONTROL_TITLE : MAIL.replySendTitle}
          disabled={replyDisabled}
          aria-keyshortcuts="Meta+Enter Control+Enter"
          onClick={() => void runMailAction('reply')}
        >
          {actionInFlight === 'reply' ? MAIL.replying : MAIL.replySend}
          <ShortcutKey keys={sendShortcutLabel()} />
        </Button>
      </div>
    </>
  );

  return (
    <section>
      <PageHeader
        compact
        // Pull the one-row header into the page's top padding too: the mail
        // list, not the opener, is what this page is for.
        className="-mt-6"
        title={MAIL.title}
        synopsis={synopsis}
        meta={
          <>
            <SseIndicator state={sseState} />
            {error && (
              <span className="normal-case text-body text-accent" role="alert">
                {error}
              </span>
            )}
            {readOnly && <ReadOnlyBadge />}
            <Button
              size="sm"
              onClick={() => setComposing(true)}
              disabled={composeDisabled}
              aria-keyshortcuts="C"
              title={
                readOnly
                  ? READ_ONLY_CONTROL_TITLE
                  : viewingAs.isOperator
                    ? MAIL.composeTitle
                    : MAIL.composeSwitchBack
              }
            >
              {MAIL.compose}
              <ShortcutKey keys="C" />
            </Button>
            <Button size="sm" onClick={() => void refresh()} disabled={loading}>
              {loading ? MAIL.refreshing : MAIL.refresh}
            </Button>
          </>
        }
      />

      {/* Below sm the reading-as rail stacks above the list; its divider
          rotates from right-edge rule to bottom rule in AgentPanel. The list
          and the opened mail share the rest of the width: side by side from
          lg up (the mail pane grows with the window), stacked below that with
          the opened mail first so a click never lands off-screen. */}
      <div className="flex flex-col gap-8 sm:flex-row sm:items-start">
        <AgentPanel
          buckets={aliasBuckets}
          loading={aliasesLoading}
          sessionsUnavailable={sessionsUnavailable}
          value={viewingAs.alias}
          onChange={setAlias}
          onReset={resetToOperator}
          isOperator={viewingAs.isOperator}
        >
          {/* 메일함 고르기는 「내 메일함」 아래 같은 칼럼(ca-nakxbw). */}
          <BoxNav box={box} onChange={setBox} inboxUnread={inboxUnreadCount} />
        </AgentPanel>

        <div className="flex-1 min-w-0 flex flex-col gap-8 lg:flex-row lg:items-start">
          <div className="flex-1 min-w-0">
            <div className="mb-6 space-y-3">
              <ListSearchBar
                variant="box"
                value={filters.search}
                onChange={filters.setSearch}
                placeholder={MAIL.searchPlaceholder}
                matchCount={filters.totalMatches}
                totalCount={items.length}
                ariaLabel={MAIL.searchAria}
              />
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-4 flex-wrap">
                  {box === 'inbox' && (
                    <>
                      <MailFilterSwitch
                        on={unreadOnly}
                        onToggle={toggleUnreadOnly}
                        label={MAIL.unreadOnly}
                        title={MAIL.unreadOnlyTitle}
                      />
                      <MailFilterSwitch
                        on={answerOnly}
                        onToggle={toggleAnswerOnly}
                        label={MAIL.answerOnly}
                        title={MAIL.answerOnlyTitle}
                      />
                    </>
                  )}
                  {tagFilterChip}
                </div>
                <div className="flex items-baseline gap-3 flex-wrap">
                  {viewSelect}
                  <MailHistoryControls
                    limit={historyLimit}
                    onLimitChange={setHistoryLimit}
                    onWindowChange={setHistoryWindow}
                    window={historyWindow}
                  />
                </div>
              </div>
              {archivedBox && (
                <p
                  role="note"
                  className="rounded-sm border border-rule bg-surface-tint px-3 py-2 text-body text-fg-muted"
                >
                  {MAIL.archivedNotice}
                </p>
              )}
            </div>

            {selectable && visibleRows.length > 0 && (
              <div className="mb-6">
                <MailSelectionBar
                  selectedCount={selectedCount}
                  allSelected={allSelected}
                  onToggleAll={toggleSelectAll}
                  onMarkRead={() => void runBulkMark(true)}
                  onMarkUnread={() => void runBulkMark(false)}
                  closingCount={closingRows.length}
                  closingSelected={closingSelected}
                  onToggleClosing={toggleSelectClosing}
                  onArchive={() => void runBulkArchive()}
                  bulkInFlight={bulkInFlight}
                  readOnly={readOnly}
                />
              </div>
            )}

            <GroupedTable
              groups={threadGroups}
              columns={tableColumns}
              rowKey={(r) => r.id}
              onToggleProject={toggleGroup}
              onRowClick={(r) => void openThread(r)}
              rowProps={rowProps}
              emptyMessage={
                answerOnly && filters.search.length === 0 && tagFilter === null
                  ? MAIL.noneToAnswer(unreadOnly)
                  : unreadOnly && filters.search.length === 0 && tagFilter === null
                    ? MAIL.noneUnread
                    : filters.search.length > 0 || unreadOnly || answerOnly || tagFilter !== null
                      ? MAIL.noMatch
                      : MAIL.boxEmpty(box, aliasLabel)
              }
              perProjectEmpty={MAIL.perProjectEmpty}
              // 긴급도 묶음은 위에서 정한 종류 → 시간 순서를 그대로 쓴다(정렬 없음).
              initialSort={viewMode === 'time' ? { key: 'created_at', dir: 'desc' } : null}
            />
          </div>

          {threadFor !== null && (
            <MailSidePanel
              message={threadFor}
              reportVisible={!threadLoading && threadItems.length > 0 && report !== null}
              caption={MAIL.threadCaption(aliasLabel, threadItems.length)}
              onClose={() => setThreadFor(null)}
              attrs={
                <ThreadAttrsBar
                  priority={priorityOf(attrsOf(threadFor))}
                  tags={tagsOf(attrsOf(threadFor))}
                  autoTags={attrsOf(threadFor)?.auto_tags ?? []}
                  knownTags={threadAttrs.attrs.tags}
                  tagCounts={threadAttrs.counts}
                  count={Math.max(threadItems.length, threadCountOf(threadFor))}
                  readOnly={readOnly}
                  priorityOpen={priorityMenu === 'panel'}
                  onPriorityOpenChange={(open) => setPriorityMenu(open ? 'panel' : null)}
                  onPriority={(p) =>
                    void setPriority(
                      mailThreadKey(threadFor),
                      p,
                      Math.max(threadItems.length, threadCountOf(threadFor)),
                    )
                  }
                  tagPickerOpen={tagPickerOpen}
                  onTagPickerOpenChange={setTagPickerOpen}
                  onToggleTag={(t, on) =>
                    void threadAttrs.toggleTag(mailThreadKey(threadFor), t, on)
                  }
                  onFilterTag={(t) => setTagFilter(t)}
                />
              }
              width={panelWidth}
              onWidthChange={changePanelWidth}
              actions={
                <>
                  {!archivedBox && (
                    <Button
                      tone="quiet"
                      size="sm"
                      title={
                        readOnly
                          ? READ_ONLY_CONTROL_TITLE
                          : threadFor.read
                            ? MAIL.markUnreadTitle
                            : MAIL.markReadTitle
                      }
                      aria-keyshortcuts="U"
                      disabled={readOnly || actionInFlight !== null}
                      onClick={() => void runMailAction(threadFor.read ? 'unread' : 'read')}
                    >
                      {threadFor.read ? MAIL.markUnread : MAIL.markRead}
                      <ShortcutKey keys="U" />
                    </Button>
                  )}
                  <Button
                    tone="quiet"
                    size="sm"
                    title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
                    disabled={readOnly || !viewingAs.isOperator}
                    onClick={() => {
                      setForwardSeed(forwardSeedFor(threadFor));
                      setComposing(true);
                    }}
                  >
                    {MAIL_FORWARD.button}
                  </Button>
                  {!archivedBox && (
                    <Button
                      tone="quiet"
                      size="sm"
                      title={readOnly ? READ_ONLY_CONTROL_TITLE : MAIL.archiveTitle}
                      aria-keyshortcuts="A"
                      disabled={readOnly || actionInFlight !== null}
                      onClick={() => void runMailAction('archive')}
                    >
                      {actionInFlight === 'archive' ? MAIL.archiving : MAIL.archive}
                      <ShortcutKey keys="A" />
                    </Button>
                  )}
                </>
              }
            >
              <div className="space-y-6">
                {threadCard !== null && (
                  // 이 대화가 어느 카드 건인지 한 줄(카드 상세 열기). 진행 표시는 넣지 않는다.
                  <p className="text-body text-fg-muted [overflow-wrap:anywhere]">
                    <span className="text-label uppercase tracking-wider text-fg-faint mr-2">
                      {MAIL.threadCard}
                    </span>
                    <Link
                      to={`/beads?bead=${encodeURIComponent(threadCard.id)}`}
                      title={MAIL.threadCardOpen(threadCard.id)}
                      className="text-fg underline underline-offset-2 hover:opacity-80"
                    >
                      <span className="font-mono">{threadCard.id}</span> {threadCard.title}
                    </Link>
                  </p>
                )}
                {threadLoading ? (
                  <p className="text-fg-muted italic">{MAIL.loadingThread}</p>
                ) : threadItems.length === 0 ? (
                  <>
                    <ThreadMessage
                      message={threadFor}
                      attentionSeverity={mailSeverity(threadFor)}
                    />
                    {!archivedBox && replyBox}
                  </>
                ) : report !== null ? (
                  // 요청마다 보고서 한 장(A안 · ca-brxoax): 늘 최신 판 → 답 칸 → 주고받은 메일(본문은 기본 접힘).
                  <RequestReport
                    key={report.requestId || (threadFor.thread_id ?? threadFor.id)}
                    report={report}
                    question={pending?.question ?? ''}
                    {...(archivedBox ? {} : { answerSlot: replyBox })}
                    mail={
                      <ThreadConversation
                        startFolded
                        key={threadFor.thread_id ?? threadFor.id}
                        messages={threadItems}
                        isUnreadForViewer={isUnreadForViewer}
                        severityOf={mailSeverity}
                        title={threadFor.subject}
                      />
                    }
                  />
                ) : (
                  // Gmail식: 맨 위 최신 메일(펼침) → 그 밑 답장 칸 → 아래로 이전 메일(접힘, 최신→오래된 순).
                  <ThreadConversation
                    key={threadFor.thread_id ?? threadFor.id}
                    messages={threadItems}
                    isUnreadForViewer={isUnreadForViewer}
                    severityOf={mailSeverity}
                    // 보관함은 읽기만: 답장 칸을 두지 않는다.
                    {...(archivedBox ? {} : { replySlot: replyBox })}
                    title={threadFor.subject}
                  />
                )}
              </div>
            </MailSidePanel>
          )}
        </div>
      </div>

      {threadAttrs.undo !== null && (
        // 되돌리기 안내(시안4 ④): 오른쪽 아래, 8초 동안. ⌘Z로도 된다.
        <div
          role="status"
          className="fixed bottom-6 right-6 z-40 flex items-center gap-3 rounded-md border border-rule bg-surface px-4 py-2.5 text-body text-fg shadow-lg"
        >
          <PriorityIcon priority={threadAttrs.undo.next} />
          <span>{MAIL_PRIORITY.moved(threadAttrs.undo.next, threadAttrs.undo.count)}</span>
          <button
            type="button"
            onClick={() => void undoPriority()}
            aria-keyshortcuts="Meta+Z Control+Z"
            className="font-semibold underline underline-offset-2 hover:opacity-80 focus-mark"
          >
            {MAIL_PRIORITY.undo}
          </button>
          <kbd className="rounded-sm border border-rule px-1 font-sans text-label text-fg-faint">
            ⌘Z
          </kbd>
        </div>
      )}
      {threadAttrs.error !== null && (
        <p
          role="alert"
          className="fixed bottom-6 left-6 z-40 rounded-md border border-rule bg-surface px-4 py-2 text-body text-accent shadow-lg"
        >
          {threadAttrs.error}
        </p>
      )}

      <ComposeModal
        knownTags={threadAttrs.attrs.tags}
        onSentThread={() => void threadAttrs.reload()}
        open={composing}
        seed={forwardSeed}
        onClose={() => {
          setComposing(false);
          setForwardSeed(null);
        }}
        onSent={() => {
          const forwarded = forwardSeed !== null;
          setComposing(false);
          setForwardSeed(null);
          // 전달을 보냈으면 열어 둔 메일 창도 닫아 목록으로 돌아간다.
          // 새 메일은 열어 둔 메일(사이드 패널)과 상관없으니 그대로 둔다(ca-quq4xd).
          if (forwarded) {
            setThreadFor(null);
            setThreadItems([]);
          }
          // The mail.sent event also re-reads; this covers a closed stream.
          if (box !== 'inbox') void refresh();
        }}
      />
    </section>
  );
}

/**
 * 왼쪽 메일함 목록(ca-a8i4rq C안): 받은 메일 · 보관함 · 보낸 메일, one picked.
 * 받은 메일 carries its unread count. Sits under 「내 메일함」 in the left
 * AgentPanel column (ca-nakxbw): a column from sm up, one row below that.
 */
function BoxNav({
  box,
  onChange,
  inboxUnread,
}: {
  box: MailBox;
  onChange: (b: MailBox) => void;
  inboxUnread: number | null;
}) {
  return (
    <nav aria-label={MAIL.boxNav}>
      <ul className="flex flex-wrap gap-1 sm:flex-col sm:flex-nowrap">
        {MAIL_BOXES.map((b) => {
          const active = box === b;
          const count =
            b === 'inbox' && inboxUnread !== null && inboxUnread > 0 ? inboxUnread : null;
          return (
            <li key={b}>
              <button
                type="button"
                onClick={() => onChange(b)}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center justify-between gap-2 rounded-sm px-3 py-1.5 text-left text-body focus-mark ${
                  active
                    ? 'bg-fg text-surface font-semibold'
                    : 'text-fg-muted hover:bg-surface-tint hover:text-fg'
                }`}
              >
                <span>{MAIL.boxLabel(b)}</span>
                {count !== null && (
                  <span
                    className={`tnum rounded-full px-1.5 text-label ${active ? 'bg-surface text-fg' : 'bg-accent text-surface'}`}
                    title={MAIL.boxUnreadCount(count)}
                    aria-label={MAIL.boxUnreadCount(count)}
                  >
                    {count}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** 「안 읽은 메일만」·「답할 메일만」 켜고 끄는 스위치(받은 메일 목록 위 · 같은 모양). */
function MailFilterSwitch({
  on,
  onToggle,
  label,
  title,
}: {
  on: boolean;
  onToggle: () => void;
  label: string;
  title: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      title={title}
      className="inline-flex items-center gap-2 rounded-sm text-body text-fg-muted hover:text-fg focus-mark"
    >
      <span
        aria-hidden="true"
        className={`relative inline-block h-4 w-7 rounded-full border ${on ? 'border-fg bg-fg' : 'border-rule bg-surface-tint'}`}
      >
        <span
          className={`absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full ${on ? 'left-[0.8rem] bg-surface' : 'left-0.5 bg-fg-faint'}`}
        />
      </span>
      <span className={on ? 'text-fg font-medium' : undefined}>{label}</span>
    </button>
  );
}

// Editorial bulk-action line (plasmacity-dashboard-mp3g): a select-all affordance
// and the read-state writes for the selected set, on one hairline-ruled row.
// Flat page register — no card, no sticky toolbar; words on every action so the
// row reads in greyscale (DESIGN.md §States).
// ca-9tahz5 B안: 「[완료]·[닫음]만 고르기」 beside select-all, and 「보관」 beside
// the read-state marks — archive cannot be undone, so it asks once more in place.
function MailSelectionBar({
  selectedCount,
  allSelected,
  onToggleAll,
  onMarkRead,
  onMarkUnread,
  closingCount,
  closingSelected,
  onToggleClosing,
  onArchive,
  bulkInFlight,
  readOnly,
}: {
  selectedCount: number;
  allSelected: boolean;
  onToggleAll: () => void;
  onMarkRead: () => void;
  onMarkUnread: () => void;
  closingCount: number;
  closingSelected: boolean;
  onToggleClosing: () => void;
  onArchive: () => void;
  bulkInFlight: BulkAction | null;
  readOnly: boolean;
}) {
  const allRef = useRef<HTMLInputElement>(null);
  const someSelected = selectedCount > 0;
  useEffect(() => {
    if (allRef.current !== null) allRef.current.indeterminate = someSelected && !allSelected;
  }, [someSelected, allSelected]);
  const [confirmArchive, setConfirmArchive] = useState(false);
  // A changed selection asks again: the question names how many go.
  useEffect(() => {
    setConfirmArchive(false);
  }, [selectedCount]);
  const busy = bulkInFlight !== null;
  const title = readOnly ? READ_ONLY_CONTROL_TITLE : undefined;
  return (
    <div
      className="flex items-baseline justify-between gap-4 flex-wrap border-b border-rule pb-3"
      role="region"
      aria-label={MAIL.bulkRegion}
    >
      <label className="flex items-baseline gap-2 text-label uppercase tracking-wider text-fg-muted cursor-pointer">
        <input
          ref={allRef}
          type="checkbox"
          className="h-3.5 w-3.5 translate-y-[2px] cursor-pointer accent-fg focus-mark"
          checked={allSelected}
          onChange={onToggleAll}
          aria-label={MAIL.selectAllAria}
        />
        <span>{someSelected ? MAIL.selected(selectedCount) : MAIL.selectAll}</span>
      </label>
      {closingCount > 0 && (
        <label
          className="flex items-baseline gap-2 text-label uppercase tracking-wider text-fg-muted cursor-pointer"
          title={MAIL.selectClosingTitle}
        >
          <input
            type="checkbox"
            className="h-3.5 w-3.5 translate-y-[2px] cursor-pointer accent-fg focus-mark"
            checked={closingSelected}
            onChange={onToggleClosing}
            aria-label={MAIL.selectClosingAria}
          />
          <span>{MAIL.selectClosing(closingCount)}</span>
        </label>
      )}
      <span className="flex-1" aria-hidden="true" />
      {someSelected && confirmArchive && (
        <div className="flex items-baseline gap-3" role="group" aria-label={MAIL.bulkArchive}>
          <span className="text-body text-fg">{MAIL.bulkArchiveConfirm(selectedCount)}</span>
          <Button
            size="sm"
            tone="quiet"
            onClick={() => {
              setConfirmArchive(false);
              onArchive();
            }}
            disabled={readOnly || busy}
            title={title}
          >
            {MAIL.bulkArchiveConfirmYes}
          </Button>
          <Button size="sm" tone="quiet" onClick={() => setConfirmArchive(false)}>
            {MAIL.bulkArchiveCancel}
          </Button>
        </div>
      )}
      {someSelected && !confirmArchive && (
        <div className="flex items-baseline gap-3">
          {readOnly && <ReadOnlyBadge />}
          <Button
            size="sm"
            tone="quiet"
            onClick={onMarkRead}
            disabled={readOnly || busy}
            title={title}
          >
            {bulkInFlight === 'read' ? MAIL.marking : MAIL.markRead}
          </Button>
          <Button
            size="sm"
            tone="quiet"
            onClick={onMarkUnread}
            disabled={readOnly || busy}
            title={title}
          >
            {bulkInFlight === 'unread' ? MAIL.marking : MAIL.markUnread}
          </Button>
          <Button
            size="sm"
            tone="quiet"
            onClick={() => setConfirmArchive(true)}
            disabled={readOnly || busy}
            title={title ?? MAIL.bulkArchiveTitle}
          >
            {bulkInFlight === 'archive' ? MAIL.bulkArchiving : MAIL.bulkArchive}
          </Button>
        </div>
      )}
    </div>
  );
}

function MailHistoryControls({
  limit,
  onLimitChange,
  onWindowChange,
  window,
}: {
  limit: MailHistoryLimit;
  onLimitChange: (value: MailHistoryLimit) => void;
  onWindowChange: (value: MailHistoryWindow) => void;
  window: MailHistoryWindow;
}) {
  return (
    <div className="flex items-baseline gap-3 flex-wrap">
      <label className="flex items-baseline gap-2 text-label uppercase tracking-wider text-fg-muted">
        <span>{MAIL.window}</span>
        <select
          aria-label={MAIL.windowAria}
          value={window}
          onChange={(e) => onWindowChange(toMailHistoryWindow(e.target.value))}
          className="bg-transparent border border-rule rounded-sm px-2 py-1 text-label uppercase tracking-wider text-fg-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40"
        >
          {MAIL_HISTORY_WINDOWS.map((historyWindow) => (
            <option key={historyWindow} value={historyWindow}>
              {mailWindowLabel(historyWindow)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-baseline gap-2 text-label uppercase tracking-wider text-fg-muted">
        <span>{MAIL.history}</span>
        <select
          aria-label={MAIL.historyAria}
          value={limit}
          onChange={(e) => onLimitChange(toMailHistoryLimit(e.target.value))}
          className="bg-transparent border border-rule rounded-sm px-2 py-1 text-label uppercase tracking-wider text-fg-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/40"
        >
          {MAIL_HISTORY_LIMITS.map((historyLimit) => (
            <option key={historyLimit} value={historyLimit}>
              {MAIL.recent(historyLimit)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function toMailHistoryLimit(value: string): MailHistoryLimit {
  const parsed = Number(value);
  return MAIL_HISTORY_LIMITS.includes(parsed as MailHistoryLimit)
    ? (parsed as MailHistoryLimit)
    : DEFAULT_MAIL_HISTORY_LIMIT;
}

function toMailHistoryWindow(value: string): MailHistoryWindow {
  return MAIL_HISTORY_WINDOWS.includes(value as MailHistoryWindow)
    ? (value as MailHistoryWindow)
    : DEFAULT_MAIL_HISTORY_WINDOW;
}

function mailWindowLabel(window: MailHistoryWindow): string {
  return MAIL.windowLabel(window);
}

function normalizeSelectedMessageParam(value: string | null): string | null {
  const clean = value?.trim();
  return clean && clean.length > 0 ? clean : null;
}

/** 열어 본 메일 폭을 이 브라우저에 기억하는 자리(ca-a8i4rq). */
const MAIL_PANEL_WIDTH_KEY = 'mail:side-panel-width';
/** 가장 좁은 폭: 제목·버튼 한 줄이 들어가는 정도. */
export const MAIL_PANEL_MIN_WIDTH = 420;
/** 가장 넓은 폭(아주 넓은 창에서도). */
export const MAIL_PANEL_MAX_WIDTH = 1400;
/**
 * 패널을 넓혀도 메일 목록 쪽(왼쪽 메일함 목록 포함)에 남기는 폭 — 보낸 사람·제목·시각이
 * 한 줄에 읽히는 정도. 아래 lg:max-w-[calc(100%-42rem)](= 640px + 사이 2rem)과 같은 값.
 */
export const MAIL_LIST_MIN_WIDTH = 640;
/** ←→ 키 한 번에 바뀌는 폭. */
const MAIL_PANEL_KEY_STEP = 32;

/**
 * The panel width kept inside its bounds: at least MAIL_PANEL_MIN_WIDTH, at
 * most MAIL_PANEL_MAX_WIDTH and never so wide that the list beside it drops
 * under MAIL_LIST_MIN_WIDTH (`room` = the width the list and panel share; 0 =
 * unknown, only the fixed bounds apply).
 */
export function clampMailPanelWidth(width: number, room: number): number {
  const roomMax = room > 0 ? room - MAIL_LIST_MIN_WIDTH : MAIL_PANEL_MAX_WIDTH;
  const max = Math.max(MAIL_PANEL_MIN_WIDTH, Math.min(MAIL_PANEL_MAX_WIDTH, roomMax));
  return Math.round(Math.min(max, Math.max(MAIL_PANEL_MIN_WIDTH, width)));
}

function readMailPanelWidth(): number | null {
  const got = readBrowserStorage('localStorage', MAIL_PANEL_WIDTH_KEY, 'MailPage');
  if (got.status !== 'found' || got.value === null) return null;
  const width = Number(got.value);
  return Number.isFinite(width) && width > 0 ? clampMailPanelWidth(width, 0) : null;
}

/** The width the list and the panel share (the row minus its gap). */
function mailPanelRoom(panel: HTMLElement | null): number {
  const row = panel?.parentElement;
  if (row === null || row === undefined) return 0;
  const gap = Number.parseFloat(getComputedStyle(row).columnGap);
  return row.clientWidth - (Number.isFinite(gap) ? gap : 0);
}

/**
 * The opened thread, beside the list instead of over it: the list stays
 * visible (and clickable) while the operator reads and answers. Opening
 * another mail swaps the content in place — no open/close motion — and from lg
 * up the divider on its left edge drags its width (kept by the page).
 */
function MailSidePanel({
  message,
  reportVisible,
  caption,
  onClose,
  actions,
  attrs,
  width,
  onWidthChange,
  children,
}: {
  message: SupervisorMailItem;
  reportVisible: boolean;
  caption: string;
  onClose: () => void;
  actions: ReactNode;
  /** Urgency and tags of the conversation, right under the subject (시안4 ⑤). */
  attrs?: ReactNode;
  /** Dragged width in px (lg and up), or null for the default width. */
  width: number | null;
  /** A new width; `commit` once the drag (or key press) is done, to remember it. */
  onWidthChange: (width: number | null, commit: boolean) => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 새 메일 창 등 위에 뜬 창이 Esc를 받았으면(defaultPrevented) 그 창만 닫히고 이 패널은 그대로 둔다(ca-nk2jx).
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Stacked (narrow) layout: bring the opened mail into view.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null || typeof window.matchMedia !== 'function') return;
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    // 보고서가 늦게 나타나면 로딩 중 시작한 패널 이동을 끝내고 제목에 맞춘다.
    // 같은 보고서의 내용 갱신·메일 펼침은 읽던 위치를 바꾸지 않는다.
    if (reportVisible) {
      el.querySelector('[data-request-report]')?.scrollIntoView?.({
        block: 'start',
        behavior: 'instant',
      });
    } else {
      el.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
  }, [message.id, reportVisible]);

  const [dragging, setDragging] = useState(false);
  const currentWidth = () => {
    const shown = ref.current?.getBoundingClientRect().width ?? 0;
    return shown > 0 ? shown : (width ?? 0);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = currentWidth();
    const room = mailPanelRoom(ref.current);
    let last = clampMailPanelWidth(startWidth, room);
    setDragging(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    // The divider is on the panel's left edge: dragging left widens it.
    const onMove = (ev: PointerEvent) => {
      last = clampMailPanelWidth(startWidth + (startX - ev.clientX), room);
      onWidthChange(last, false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      setDragging(false);
      onWidthChange(last, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.key === 'ArrowLeft' ? MAIL_PANEL_KEY_STEP : -MAIL_PANEL_KEY_STEP;
    onWidthChange(clampMailPanelWidth(currentWidth() + step, mailPanelRoom(ref.current)), true);
  };

  const sized = width !== null;
  return (
    <div
      ref={ref}
      data-testid="mail-side-panel"
      style={sized ? ({ '--mail-panel-w': `${width}px` } as CSSProperties) : undefined}
      className={`relative order-first w-full min-w-0 shrink-0 lg:order-none lg:sticky lg:top-6 ${
        sized
          ? 'lg:w-[var(--mail-panel-w)] lg:max-w-[calc(100%-42rem)]'
          : 'lg:w-[24rem] xl:w-[clamp(28rem,42%,64rem)]'
      }`}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={MAIL.panelResize}
        title={MAIL.panelResizeTitle}
        aria-valuemin={MAIL_PANEL_MIN_WIDTH}
        aria-valuemax={MAIL_PANEL_MAX_WIDTH}
        {...(width !== null ? { 'aria-valuenow': width } : {})}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        onDoubleClick={() => onWidthChange(null, true)}
        className="group absolute inset-y-0 left-0 z-20 hidden w-3 -translate-x-1/2 cursor-col-resize justify-center focus-mark lg:flex"
      >
        <span
          aria-hidden="true"
          className={`h-full w-0.5 ${dragging ? 'bg-accent' : 'bg-transparent group-hover:bg-accent/60 group-focus-visible:bg-accent'}`}
        />
      </div>
      <aside
        aria-label={MAIL.sidePanel}
        className="w-full min-w-0 border-b border-rule pb-6 lg:border-b-0 lg:border-l lg:pb-0 lg:pl-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto"
      >
        {/* Head (subject · caption · actions · close) stays pinned while the
            thread scrolls beneath it inside the panel. */}
        <div
          data-testid="mail-side-panel-head"
          className="lg:sticky lg:top-0 lg:z-10 bg-surface pb-4 mb-4 border-b border-rule"
        >
          <header className="flex items-start justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h2 className="text-headline font-semibold text-fg [overflow-wrap:anywhere]">
                {message.subject}
              </h2>
              <p className="text-label text-fg-faint mt-1">{caption}</p>
              {attrs}
            </div>
            {/* 글자 없는 닫기(✕) 버튼은 단축키 Esc를 버튼 밑에 붙인다(ca-e9jtrp 시안 A). */}
            <div className="shrink-0 flex flex-col items-center gap-1 text-fg-muted">
              <button
                type="button"
                onClick={onClose}
                aria-label={MAIL.closePanel}
                aria-keyshortcuts="Escape"
                title={MAIL.closePanelTitle}
                className="inline-flex h-9 w-9 items-center justify-center border border-rule bg-surface text-fg hover:bg-surface-tint focus-mark"
              >
                <svg
                  viewBox="0 0 16 16"
                  width="16"
                  height="16"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <path d="M3 3l10 10M13 3L3 13" />
                </svg>
              </button>
              <ShortcutKey keys="Esc" />
            </div>
          </header>
          <div className="flex items-baseline gap-2">{actions}</div>
        </div>
        {children}
      </aside>
    </div>
  );
}

/** 새 메일 단축키 C — 메일 탭 밖(GlobalComposeShortcut)과 같은 규칙이라 한곳(composeShortcut.ts)에 둔다. */
export { isComposeShortcut };

/**
 * 읽음 표시 단축키 U(열어 둔 메일을 읽음 ↔ 안 읽음). 다른 키와 함께 누르면 아니다.
 * 한글 자판에서도 같은 자리 키(ㅕ)로 되게 글자 대신 키 자리(KeyU)도 본다.
 */
export function isMarkReadShortcut(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.repeat || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (isTypingTarget(e.target)) return false;
  return e.code === 'KeyU' || e.key === 'u' || e.key === 'U';
}

/**
 * 보관 단축키 A(열어 둔 메일을 보관 · ca-qtnkng). 다른 키와 함께 누르면 아니다(⌘A 모두 고르기는 그대로).
 * 한글 자판에서도 같은 자리 키(ㅁ)로 되게 글자 대신 키 자리(KeyA)도 본다.
 */
export function isArchiveShortcut(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.repeat || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (isTypingTarget(e.target)) return false;
  return e.code === 'KeyA' || e.key === 'a' || e.key === 'A';
}

/**
 * 보내기 단축키 Cmd+Enter(맥) · Ctrl+Enter(윈도)를 바로 보낼 수 있는 누름인가(한글 조합 중이 아님).
 * 조합 중 누름은 useSendShortcut이 기억했다가 조합이 끝나면 보낸다.
 */
export function isSendShortcut(e: KeyboardEvent): boolean {
  return isSendCombo(e) && !isImeComposing(e);
}

/** 전달할 메일을 새 메일 창의 처음 내용으로: 「전달: 제목」, 본문 위에 원 메일 머리말. */
export function forwardSeedFor(mail: SupervisorMailItem): ComposeSeed {
  const when = Number.isFinite(Date.parse(mail.created_at))
    ? new Date(mail.created_at).toLocaleString('ko-KR', { hourCycle: 'h23' })
    : mail.created_at;
  const body = [
    '',
    '',
    MAIL_FORWARD.header,
    MAIL_FORWARD.from(mail.from),
    MAIL_FORWARD.to(mail.to),
    MAIL_FORWARD.at(when),
    MAIL_FORWARD.subjectLine(mail.subject),
    '',
    mail.body,
  ].join('\n');
  return { key: mail.id, subject: MAIL_FORWARD.subject(mail.subject), body };
}

type MailViewMode = 'priority' | 'time';
const MAIL_VIEW_STORAGE_KEY = 'mail:view-mode';

// 받은 메일 목록 위 스위치(ca-epws0m): kept in this browser like the side panel
// width, so a reload or a server restart opens 받은 메일 the way it was left.
const MAIL_UNREAD_ONLY_KEY = 'mail:unread-only';
const MAIL_ANSWER_ONLY_KEY = 'mail:answer-only';

function readMailSwitch(key: string): boolean {
  const got = readBrowserStorage('localStorage', key, 'MailPage');
  return got.status === 'found' && got.value === '1';
}

function writeMailSwitch(key: string, on: boolean): void {
  if (on) writeBrowserStorage('localStorage', key, '1', 'MailPage');
  else removeBrowserStorage('localStorage', key, 'MailPage');
}

function readMailViewMode(): MailViewMode {
  const got = readBrowserStorage('localStorage', MAIL_VIEW_STORAGE_KEY, 'MailPage');
  return got.status === 'found' && got.value === 'time' ? 'time' : 'priority';
}

/**
 * A letter shortcut pressed alone (P, L). Matches the key position too (KeyP),
 * so it works with the Korean keyboard layout (ㅔ, ㅣ). Never inside a text box.
 */
export function plainLetterShortcut<K extends string>(
  e: KeyboardEvent,
  letters: ReadonlyArray<K>,
): K | null {
  if (e.defaultPrevented || e.repeat || e.isComposing) return null;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  if (isTypingTarget(e.target)) return null;
  for (const l of letters) {
    if (e.code === `Key${l}` || e.key.toUpperCase() === l) return l;
  }
  return null;
}

/** ⌘Z (Mac) · Ctrl+Z, outside text boxes (where it undoes typing instead). */
export function isUndoShortcut(e: KeyboardEvent): boolean {
  if (e.isComposing || e.shiftKey || e.altKey) return false;
  if (!(e.metaKey || e.ctrlKey)) return false;
  if (isTypingTarget(e.target)) return false;
  return e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z';
}

/**
 * The opened conversation's urgency and tags in one block under the subject
 * (시안4 ⑤): the level as a button with its menu and what it reaches, then the
 * tags with × and 「＋ 태그」.
 */
function ThreadAttrsBar({
  priority,
  tags,
  autoTags,
  knownTags,
  tagCounts,
  count,
  readOnly,
  priorityOpen,
  onPriorityOpenChange,
  onPriority,
  tagPickerOpen,
  onTagPickerOpenChange,
  onToggleTag,
  onFilterTag,
}: {
  priority: MailPriority;
  tags: ReadonlyArray<string>;
  autoTags: ReadonlyArray<string>;
  knownTags: ReadonlyArray<string>;
  tagCounts: ReadonlyMap<string, number>;
  count: number;
  readOnly: boolean;
  priorityOpen: boolean;
  onPriorityOpenChange: (open: boolean) => void;
  onPriority: (p: MailPriority) => void;
  tagPickerOpen: boolean;
  onTagPickerOpenChange: (open: boolean) => void;
  onToggleTag: (tag: string, on: boolean) => void;
  onFilterTag: (tag: string) => void;
}) {
  return (
    <dl
      data-testid="mail-thread-attrs"
      className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-md border border-rule px-3 py-2"
    >
      <dt className="text-label uppercase tracking-wider text-fg-faint">{MAIL_PRIORITY.field}</dt>
      <dd className="flex flex-wrap items-center gap-2">
        <PriorityButton
          priority={priority}
          threadCount={count}
          open={priorityOpen}
          onOpenChange={onPriorityOpenChange}
          onPick={onPriority}
          disabled={readOnly}
          showLabel
        />
        <span className="text-label text-fg-faint" title={MAIL_PRIORITY.scopeNote}>
          {MAIL_PRIORITY.scope(count)}
        </span>
      </dd>
      <dt className="text-label uppercase tracking-wider text-fg-faint">{MAIL_TAGS.field}</dt>
      <dd className="flex flex-wrap items-center gap-1.5">
        {tags.map((t) => (
          <TagChip
            key={t}
            tag={t}
            auto={autoTags.includes(t)}
            onClick={() => onFilterTag(t)}
            {...(readOnly ? {} : { onRemove: () => onToggleTag(t, false) })}
          />
        ))}
        <AddTagButton
          known={knownTags}
          counts={tagCounts}
          selected={tags}
          onToggle={onToggleTag}
          open={tagPickerOpen}
          onOpenChange={onTagPickerOpenChange}
          disabled={readOnly}
        />
      </dd>
    </dl>
  );
}
