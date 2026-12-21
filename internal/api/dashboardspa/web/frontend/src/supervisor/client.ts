import { createClient, type Client as GeneratedSupervisorClient } from '@hey-api/client-fetch';
import {
  createBead as postSupervisorBead,
  getHealth,
  getV0Cities,
  getV0CityByCityNameAgentModels,
  getV0CityByCityNameAgents,
  getV0CityByCityNameBeadById,
  getV0CityByCityNameBeads,
  getV0CityByCityNameEvents,
  getV0CityByCityNameFormulasByName,
  getV0CityByCityNameFormulasFeed,
  getV0CityByCityNameWorkflowRules,
  getV0CityByCityNamePackTabs,
  getV0CityByCityNamePackTabsById,
  getV0CityByCityNameHealth,
  getV0CityByCityNameMail,
  getV0CityByCityNameMailThreadById,
  getV0CityByCityNameMailThreadAttrs,
  postV0CityByCityNameMailThreadAttrs,
  postV0CityByCityNameMailThreadAttrsAutotag,
  getV0CityByCityNamePending,
  getV0CityByCityNameRigs,
  getV0CityByCityNameRunsCensus,
  getV0CityByCityNameSessionByIdPending,
  getV0CityByCityNameSessionByIdTranscript,
  getV0CityByCityNameSessions,
  getV0CityByCityNameStatus,
  getV0CityByCityNameUsage,
  getV0CityByCityNameWorkflowByWorkflowId,
  patchV0CityByCityNameBeadById,
  postV0CityByCityNameBeadByIdClose,
  getV0CityByCityNameBeadByIdComments,
  postV0CityByCityNameBeadByIdReview,
  postV0CityByCityNameSling,
  postV0CityByCityNameMailByIdArchive,
  postV0CityByCityNameMailByIdMarkUnread,
  postV0CityByCityNameMailByIdRead,
  putV0CityByCityNameAgentModels,
  replyMail as postSupervisorMailReply,
  respondSession as postSupervisorSessionRespond,
  sendMail as postSupervisorMail,
} from 'gas-city-dashboard-shared/pc-supervisor';
import type {
  AgentModelSetInputBody,
  AgentModelSetResponseBody,
  AgentModelsBody,
  Bead,
  BeadCommentsResponse,
  BeadReviewInputBody,
  BeadReviewResponse,
  BeadCreateInputBody,
  BeadUpdateBody,
  FormulaFeedBody,
  GetV0CityByCityNameBeadsData,
  GetV0CityByCityNameEventsData,
  GetV0CityByCityNameFormulasFeedData,
  GetV0CityByCityNameFormulasByNameData,
  GetHealthResponse,
  GetV0CityByCityNameHealthResponse,
  GetV0CityByCityNameMailData,
  GetV0CityByCityNameSessionByIdTranscriptData,
  GetV0CityByCityNameStatusResponse,
  GetV0CityByCityNameWorkflowByWorkflowIdData,
  GetV0CityByCityNameMailThreadByIdData,
  ListBodyBead,
  ListBodyAgentResponse,
  ListBodyCityPendingEntry,
  ListBodyRigResponse,
  ListBodyWireEvent,
  MailReplyInputBody,
  MailSendInputBody,
  FormulaDetailResponse,
  WorkflowRulesResponse,
  PackTabsResponse,
  PackTabResponse,
  MailListBody,
  MailThreadAttrsListOutputBody,
  MailThreadAttrsUpdateInputBody,
  MailThreadAttrsUpdateOutputBody,
  MailThreadAutoTagOutputBody,
  Message,
  ListBodySessionResponse,
  OkResponseBody,
  PostV0CityByCityNameMailByIdArchiveData,
  PostV0CityByCityNameMailByIdMarkUnreadData,
  PostV0CityByCityNameMailByIdReadData,
  ReplyMailData,
  RespondSessionResponse,
  RunsCensusOutputBody,
  SessionTranscriptGetResponse,
  SessionPendingResponse,
  SessionRespondInputBody,
  SlingInputBody,
  SlingResponse,
  SupervisorCitiesOutputBody,
  UsageBody,
  StreamSessionData,
  WorkflowSnapshotResponse,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { cityVisit } from '../api/cityBase';
import { SupervisorApiError, unwrapSupervisorResult, type SupervisorResult } from './errors';
import {
  SUPERVISOR_PROXY_BASE_URL,
  resolveClientBaseUrl,
  resolveSupervisorBaseUrl,
  supervisorUrl,
} from './url';

export const SUPERVISOR_REQUEST_TIMEOUT_MS = 60_000;
export const PC_MUTATION_HEADERS = {
  'X-GC-Request': 'dashboard',
} as const;

export { SupervisorApiError, SUPERVISOR_PROXY_BASE_URL };

type SessionStreamFormat = NonNullable<NonNullable<StreamSessionData['query']>['format']>;
type SessionTranscriptFormat = NonNullable<
  NonNullable<GetV0CityByCityNameSessionByIdTranscriptData['query']>['format']
>;

export interface SupervisorApi {
  readonly baseUrl: string;
  health(): Promise<GetHealthResponse>;
  cityHealth(cityName: string): Promise<GetV0CityByCityNameHealthResponse>;
  cityStatus(cityName: string): Promise<GetV0CityByCityNameStatusResponse>;
  cityUsage(cityName: string): Promise<UsageBody>;
  runCensus(cityName: string): Promise<RunsCensusOutputBody>;
  listCities(): Promise<SupervisorCitiesOutputBody>;
  listAgents(cityName: string): Promise<ListBodyAgentResponse>;
  /** Each agent's model for its next sessions, with the selectable models. */
  agentModels(cityName: string): Promise<AgentModelsBody>;
  /** Record the model an agent's next sessions launch with ("" clears the override). */
  setAgentModel(cityName: string, body: AgentModelSetInputBody): Promise<AgentModelSetResponseBody>;
  listRigs(cityName: string): Promise<ListBodyRigResponse>;
  listBeads(
    cityName: string,
    query?: NonNullable<GetV0CityByCityNameBeadsData['query']>,
    signal?: AbortSignal,
  ): Promise<ListBodyBead>;
  listEvents(
    cityName: string,
    query?: NonNullable<GetV0CityByCityNameEventsData['query']>,
  ): Promise<ListBodyWireEvent>;
  getBead(cityName: string, id: string): Promise<Bead>;
  createBead(cityName: string, body: BeadCreateInputBody): Promise<Bead>;
  updateBead(cityName: string, id: string, body: BeadUpdateBody): Promise<OkResponseBody>;
  closeBead(cityName: string, id: string): Promise<OkResponseBody>;
  beadComments(cityName: string, id: string): Promise<BeadCommentsResponse>;
  reviewBead(cityName: string, id: string, body: BeadReviewInputBody): Promise<BeadReviewResponse>;
  sling(cityName: string, body: SlingInputBody): Promise<SlingResponse>;
  listMail(
    cityName: string,
    query?: NonNullable<GetV0CityByCityNameMailData['query']>,
  ): Promise<MailListBody>;
  formulaFeed(
    cityName: string,
    query?: NonNullable<GetV0CityByCityNameFormulasFeedData['query']>,
  ): Promise<FormulaFeedBody>;
  sendMail(cityName: string, body: MailSendInputBody): Promise<Message>;
  mailThread(
    cityName: string,
    threadId: string,
    query?: NonNullable<GetV0CityByCityNameMailThreadByIdData['query']>,
  ): Promise<MailListBody>;
  markMailRead(
    cityName: string,
    id: string,
    query?: NonNullable<PostV0CityByCityNameMailByIdReadData['query']>,
  ): Promise<OkResponseBody>;
  markMailUnread(
    cityName: string,
    id: string,
    query?: NonNullable<PostV0CityByCityNameMailByIdMarkUnreadData['query']>,
  ): Promise<OkResponseBody>;
  archiveMail(
    cityName: string,
    id: string,
    query?: NonNullable<PostV0CityByCityNameMailByIdArchiveData['query']>,
  ): Promise<OkResponseBody>;
  replyMail(
    cityName: string,
    id: string,
    body: MailReplyInputBody,
    query?: NonNullable<ReplyMailData['query']>,
  ): Promise<Message>;
  /** Urgency and topic tags per mail conversation (plasmacity ca-b69dn). */
  mailThreadAttrs(cityName: string): Promise<MailThreadAttrsListOutputBody>;
  updateMailThreadAttrs(
    cityName: string,
    body: MailThreadAttrsUpdateInputBody,
  ): Promise<MailThreadAttrsUpdateOutputBody>;
  autoTagMailThreads(cityName: string, threads: string[]): Promise<MailThreadAutoTagOutputBody>;
  cityEventStreamUrl(cityName: string, afterSeq?: string): string;
  sessionStreamUrl(
    cityName: string,
    sessionId: string,
    afterCursor?: string,
    format?: SessionStreamFormat,
  ): string;
  /**
   * Every session in the city. `state` filters by session state; "all" adds
   * closed sessions to the open ones (the default lists open sessions only).
   */
  listSessions(cityName: string, state?: string): Promise<ListBodySessionResponse>;
  cityPending?(cityName: string): Promise<ListBodyCityPendingEntry>;
  sessionPending(cityName: string, sessionId: string): Promise<SessionPendingResponse>;
  /** Never join a dashboard read when validating a user response. */
  freshSessionPending?(cityName: string, sessionId: string): Promise<SessionPendingResponse>;
  respondSession(
    cityName: string,
    sessionId: string,
    body: SessionRespondInputBody,
  ): Promise<RespondSessionResponse>;
  sessionTranscript(
    cityName: string,
    sessionId: string,
    format?: SessionTranscriptFormat,
  ): Promise<SessionTranscriptGetResponse>;
  workflowRun(
    cityName: string,
    workflowId: string,
    query?: NonNullable<GetV0CityByCityNameWorkflowByWorkflowIdData['query']>,
  ): Promise<WorkflowSnapshotResponse>;
  formulaDetail(
    cityName: string,
    name: string,
    query: GetV0CityByCityNameFormulasByNameData['query'],
  ): Promise<FormulaDetailResponse>;
  workflowRules(cityName: string, formula?: string): Promise<WorkflowRulesResponse>;
  packTabs(cityName: string): Promise<PackTabsResponse>;
  packTab(cityName: string, id: string): Promise<PackTabResponse>;
  /** URL of the pack tab's HTML document, for a sandboxed iframe `src`. */
  packTabDocumentUrl(cityName: string, id: string): string;
  mutationHeaders(): Record<keyof typeof PC_MUTATION_HEADERS, string>;
}

export interface CreateSupervisorApiOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  client?: GeneratedSupervisorClient;
  timeoutMs?: number;
}

let testSupervisorApi: SupervisorApi | null = null;
let defaultSupervisorApi: SupervisorApi | null = null;
const requestBudgetSupervisorApis = new Map<number, SupervisorApi>();

export function createSupervisorApi(options: CreateSupervisorApiOptions = {}): SupervisorApi {
  let revision = 0;
  // Scoped to one client (including origin, transport and timeout). Never retain
  // settled data or let one consumer's cancellation abort another consumer.
  function sharedRead<Args extends (string | undefined)[], T>(read: (...args: Args) => Promise<T>) {
    const flights = new Map<string, Promise<T>>();
    return (...args: Args): Promise<T> => {
      const key = JSON.stringify([cityVisit(), revision, ...args]);
      const existing = flights.get(key);
      if (existing) return existing;
      const flight = read(...args).finally(() => flights.delete(key));
      flights.set(key, flight);
      return flight;
    };
  }

  const baseUrl = options.baseUrl ?? resolveSupervisorBaseUrl();
  const clientBaseUrl = resolveClientBaseUrl(baseUrl);
  const clientOptions = {
    baseUrl: clientBaseUrl,
    headers: { Accept: 'application/json' },
    responseStyle: 'fields' as const,
    throwOnError: false,
  };
  const client =
    options.client ??
    createClient({
      ...clientOptions,
      fetch: withSupervisorTimeout(
        options.fetch ?? globalThis.fetch,
        supervisorTimeoutMs(options.timeoutMs),
      ),
    });

  const readPending = (cityName: string, sessionId: string) => {
    return unwrapSupervisorResult<SessionPendingResponse>(
      getV0CityByCityNameSessionByIdPending({
        client,
        path: { cityName, id: sessionId },
        cache: 'no-store',
      }) as Promise<SupervisorResult<SessionPendingResponse>>,
      'pc supervisor session pending response was empty',
    );
  };

  return {
    baseUrl,
    health() {
      return unwrapSupervisorResult<GetHealthResponse>(
        getHealth({ client }) as Promise<SupervisorResult<GetHealthResponse>>,
        'pc supervisor health response was empty',
      );
    },
    cityHealth(cityName) {
      return unwrapSupervisorResult<GetV0CityByCityNameHealthResponse>(
        getV0CityByCityNameHealth({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<GetV0CityByCityNameHealthResponse>>,
        'pc supervisor city health response was empty',
      );
    },
    cityStatus(cityName) {
      return unwrapSupervisorResult<GetV0CityByCityNameStatusResponse>(
        getV0CityByCityNameStatus({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<GetV0CityByCityNameStatusResponse>>,
        'pc supervisor status response was empty',
      );
    },
    cityUsage(cityName) {
      return unwrapSupervisorResult<UsageBody>(
        getV0CityByCityNameUsage({
          client,
          path: { cityName },
          query: { aggregate_only: true },
        }) as Promise<SupervisorResult<UsageBody>>,
        'pc supervisor usage response was empty',
      );
    },
    runCensus(cityName) {
      return unwrapSupervisorResult<RunsCensusOutputBody>(
        getV0CityByCityNameRunsCensus({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<RunsCensusOutputBody>>,
        'pc supervisor run census response was empty',
      );
    },
    listCities() {
      return unwrapSupervisorResult<SupervisorCitiesOutputBody>(
        getV0Cities({ client }) as Promise<SupervisorResult<SupervisorCitiesOutputBody>>,
        'pc supervisor cities response was empty',
      );
    },
    listAgents: sharedRead((cityName: string) => {
      return unwrapSupervisorResult<ListBodyAgentResponse>(
        getV0CityByCityNameAgents({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<ListBodyAgentResponse>>,
        'pc supervisor agents response was empty',
      );
    }),
    agentModels(cityName) {
      return unwrapSupervisorResult<AgentModelsBody>(
        getV0CityByCityNameAgentModels({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<AgentModelsBody>>,
        'pc supervisor agent models response was empty',
      );
    },
    setAgentModel(cityName, body) {
      return unwrapSupervisorResult<AgentModelSetResponseBody>(
        putV0CityByCityNameAgentModels({
          client,
          path: { cityName },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<AgentModelSetResponseBody>>,
        'pc supervisor agent model update response was empty',
      );
    },
    listRigs(cityName) {
      return unwrapSupervisorResult<ListBodyRigResponse>(
        getV0CityByCityNameRigs({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<ListBodyRigResponse>>,
        'pc supervisor rigs response was empty',
      );
    },
    listBeads(cityName, query, signal) {
      return unwrapSupervisorResult<ListBodyBead>(
        getV0CityByCityNameBeads({
          client,
          path: { cityName },
          ...(query === undefined ? {} : { query }),
          ...(signal === undefined ? {} : { signal }),
        }) as Promise<SupervisorResult<ListBodyBead>>,
        'pc supervisor beads response was empty',
      );
    },
    listEvents(cityName, query) {
      return unwrapSupervisorResult<ListBodyWireEvent>(
        getV0CityByCityNameEvents({
          client,
          path: { cityName },
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<ListBodyWireEvent>>,
        'pc supervisor events response was empty',
      );
    },
    getBead(cityName, id) {
      return unwrapSupervisorResult<Bead>(
        getV0CityByCityNameBeadById({
          client,
          path: { cityName, id },
        }) as Promise<SupervisorResult<Bead>>,
        'pc supervisor bead response was empty',
      );
    },
    createBead(cityName, body) {
      return unwrapSupervisorResult<Bead>(
        postSupervisorBead({
          client,
          path: { cityName },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<Bead>>,
        'pc supervisor bead create response was empty',
      );
    },
    updateBead(cityName, id, body) {
      return unwrapSupervisorResult<OkResponseBody>(
        patchV0CityByCityNameBeadById({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<OkResponseBody>>,
        'pc supervisor bead update response was empty',
      );
    },
    closeBead(cityName, id) {
      return unwrapSupervisorResult<OkResponseBody>(
        postV0CityByCityNameBeadByIdClose({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
        }) as Promise<SupervisorResult<OkResponseBody>>,
        'pc supervisor bead close response was empty',
      );
    },
    beadComments(cityName, id) {
      return unwrapSupervisorResult<BeadCommentsResponse>(
        getV0CityByCityNameBeadByIdComments({
          client,
          path: { cityName, id },
        }) as Promise<SupervisorResult<BeadCommentsResponse>>,
        'pc supervisor bead comments response was empty',
      );
    },
    reviewBead(cityName, id, body) {
      return unwrapSupervisorResult<BeadReviewResponse>(
        postV0CityByCityNameBeadByIdReview({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<BeadReviewResponse>>,
        'pc supervisor bead review response was empty',
      );
    },
    sling(cityName, body) {
      return unwrapSupervisorResult<SlingResponse>(
        postV0CityByCityNameSling({
          client,
          path: { cityName },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<SlingResponse>>,
        'pc supervisor sling response was empty',
      );
    },
    listMail(cityName, query) {
      return unwrapSupervisorResult<MailListBody>(
        getV0CityByCityNameMail({
          client,
          path: { cityName },
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<MailListBody>>,
        'pc supervisor mail response was empty',
      );
    },
    formulaFeed(cityName, query) {
      return unwrapSupervisorResult<FormulaFeedBody>(
        getV0CityByCityNameFormulasFeed({
          client,
          path: { cityName },
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<FormulaFeedBody>>,
        'pc supervisor formula feed response was empty',
      );
    },
    sendMail(cityName, body) {
      return unwrapSupervisorResult<Message>(
        postSupervisorMail({
          client,
          path: { cityName },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<Message>>,
        'pc supervisor mail send response was empty',
      );
    },
    mailThread(cityName, threadId, query) {
      return unwrapSupervisorResult<MailListBody>(
        getV0CityByCityNameMailThreadById({
          client,
          path: { cityName, id: threadId },
          ...(query ? { query } : {}),
        }) as Promise<SupervisorResult<MailListBody>>,
        'pc supervisor mail thread response was empty',
      );
    },
    markMailRead(cityName, id, query) {
      return unwrapSupervisorResult<OkResponseBody>(
        postV0CityByCityNameMailByIdRead({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<OkResponseBody>>,
        'pc supervisor mail mark-read response was empty',
      );
    },
    markMailUnread(cityName, id, query) {
      return unwrapSupervisorResult<OkResponseBody>(
        postV0CityByCityNameMailByIdMarkUnread({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<OkResponseBody>>,
        'pc supervisor mail mark-unread response was empty',
      );
    },
    archiveMail(cityName, id, query) {
      return unwrapSupervisorResult<OkResponseBody>(
        postV0CityByCityNameMailByIdArchive({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<OkResponseBody>>,
        'pc supervisor mail archive response was empty',
      );
    },
    mailThreadAttrs(cityName) {
      return unwrapSupervisorResult<MailThreadAttrsListOutputBody>(
        getV0CityByCityNameMailThreadAttrs({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<MailThreadAttrsListOutputBody>>,
        'pc supervisor mail thread-attrs response was empty',
      );
    },
    updateMailThreadAttrs(cityName, body) {
      return unwrapSupervisorResult<MailThreadAttrsUpdateOutputBody>(
        postV0CityByCityNameMailThreadAttrs({
          client,
          path: { cityName },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<MailThreadAttrsUpdateOutputBody>>,
        'pc supervisor mail thread-attrs update response was empty',
      );
    },
    autoTagMailThreads(cityName, threads) {
      return unwrapSupervisorResult<MailThreadAutoTagOutputBody>(
        postV0CityByCityNameMailThreadAttrsAutotag({
          client,
          path: { cityName },
          headers: PC_MUTATION_HEADERS,
          body: { threads },
        }) as Promise<SupervisorResult<MailThreadAutoTagOutputBody>>,
        'pc supervisor mail autotag response was empty',
      );
    },
    replyMail(cityName, id, body, query) {
      return unwrapSupervisorResult<Message>(
        postSupervisorMailReply({
          client,
          path: { cityName, id },
          headers: PC_MUTATION_HEADERS,
          body,
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<Message>>,
        'pc supervisor mail reply response was empty',
      );
    },
    cityEventStreamUrl(cityName, afterSeq) {
      return supervisorUrl(
        baseUrl,
        `/v0/city/${encodeURIComponent(cityName)}/events/stream`,
        afterSeq === undefined ? undefined : { after_seq: afterSeq },
      );
    },
    sessionStreamUrl(cityName, sessionId, afterCursor, format) {
      const query: Record<string, string> = {};
      if (afterCursor !== undefined) query.after_cursor = afterCursor;
      if (format !== undefined) query.format = format;
      return supervisorUrl(
        baseUrl,
        `/v0/city/${encodeURIComponent(cityName)}/session/${encodeURIComponent(sessionId)}/stream`,
        Object.keys(query).length > 0 ? query : undefined,
      );
    },
    listSessions: sharedRead(async (cityName: string, state?: string) => {
      // The dashboard session views want every session. Walk the keyset pages
      // until the server stops minting next_cursor and merge them, so a fleet
      // larger than one server-cap page is fully listed instead of silently
      // truncated at the first page. Each page requests the 1000-row server cap.
      // partial/partial_errors are OR-merged across pages so a backend failure
      // on any page still trips the partial-notice consumers (entityLinks).
      const merged: NonNullable<ListBodySessionResponse['items']> = [];
      const partialErrors: string[] = [];
      let total = 0;
      let partial = false;
      const seen = new Set<string>();
      let cursor: string | undefined;
      for (;;) {
        const page = await unwrapSupervisorResult<ListBodySessionResponse>(
          getV0CityByCityNameSessions({
            client,
            path: { cityName },
            query: {
              limit: 1000,
              ...(cursor === undefined ? {} : { cursor }),
              ...(state === undefined ? {} : { state }),
            },
          }) as Promise<SupervisorResult<ListBodySessionResponse>>,
          'pc supervisor sessions response was empty',
        );
        if (page.items) merged.push(...page.items);
        if (page.partial) partial = true;
        if (page.partial_errors) partialErrors.push(...page.partial_errors);
        total = page.total;
        const next = page.next_cursor;
        // Stop at the last page. The repeated-cursor guard is a safety net against
        // a server that fails to advance the cursor, so the walk can never spin
        // forever on a degenerate response.
        if (!next) break;
        if (seen.has(next)) {
          partial = true;
          break;
        }
        seen.add(next);
        cursor = next;
      }
      const result: ListBodySessionResponse = { items: merged, total };
      if (partial) result.partial = true;
      if (partialErrors.length > 0) result.partial_errors = partialErrors;
      return result;
    }),
    cityPending: sharedRead((cityName: string) =>
      unwrapSupervisorResult<ListBodyCityPendingEntry>(
        getV0CityByCityNamePending({ client, path: { cityName } }) as Promise<
          SupervisorResult<ListBodyCityPendingEntry>
        >,
        'pc supervisor city pending response was empty',
      ),
    ),
    sessionPending: sharedRead(readPending),
    freshSessionPending: readPending,
    respondSession(cityName, sessionId, body) {
      return unwrapSupervisorResult<RespondSessionResponse>(
        postSupervisorSessionRespond({
          client,
          path: { cityName, id: sessionId },
          headers: PC_MUTATION_HEADERS,
          body,
        }) as Promise<SupervisorResult<RespondSessionResponse>>,
        'pc supervisor session respond response was empty',
      ).finally(() => {
        revision++;
      });
    },
    sessionTranscript(cityName, sessionId, format) {
      return unwrapSupervisorResult<SessionTranscriptGetResponse>(
        getV0CityByCityNameSessionByIdTranscript({
          client,
          path: { cityName, id: sessionId },
          query: { format: format ?? 'conversation' },
        }) as Promise<SupervisorResult<SessionTranscriptGetResponse>>,
        'pc supervisor transcript response was empty',
      );
    },
    workflowRun(cityName, workflowId, query) {
      return unwrapSupervisorResult<WorkflowSnapshotResponse>(
        getV0CityByCityNameWorkflowByWorkflowId({
          client,
          path: { cityName, workflow_id: workflowId },
          ...(query === undefined ? {} : { query }),
        }) as Promise<SupervisorResult<WorkflowSnapshotResponse>>,
        'pc supervisor workflow response was empty',
      );
    },
    formulaDetail(cityName, name, query) {
      return unwrapSupervisorResult<FormulaDetailResponse>(
        getV0CityByCityNameFormulasByName({
          client,
          path: { cityName, name },
          query,
        }) as Promise<SupervisorResult<FormulaDetailResponse>>,
        'pc supervisor formula detail response was empty',
      );
    },
    workflowRules(cityName, formula) {
      return unwrapSupervisorResult<WorkflowRulesResponse>(
        getV0CityByCityNameWorkflowRules({
          client,
          path: { cityName },
          ...(formula === undefined ? {} : { query: { formula } }),
        }) as Promise<SupervisorResult<WorkflowRulesResponse>>,
        'pc supervisor workflow rules response was empty',
      );
    },
    packTabs(cityName) {
      return unwrapSupervisorResult<PackTabsResponse>(
        getV0CityByCityNamePackTabs({
          client,
          path: { cityName },
        }) as Promise<SupervisorResult<PackTabsResponse>>,
        'pc supervisor pack tabs response was empty',
      );
    },
    packTab(cityName, id) {
      return unwrapSupervisorResult<PackTabResponse>(
        getV0CityByCityNamePackTabsById({
          client,
          path: { cityName, id },
        }) as Promise<SupervisorResult<PackTabResponse>>,
        'pc supervisor pack tab response was empty',
      );
    },
    packTabDocumentUrl(cityName, id) {
      return supervisorUrl(
        baseUrl,
        `/v0/city/${encodeURIComponent(cityName)}/pack-tabs/${encodeURIComponent(id)}/document`,
      );
    },
    mutationHeaders() {
      return { ...PC_MUTATION_HEADERS };
    },
  };
}

export function supervisorApi(): SupervisorApi {
  if (testSupervisorApi !== null) return testSupervisorApi;
  defaultSupervisorApi ??= createSupervisorApi();
  return defaultSupervisorApi;
}

export function supervisorApiForRequestBudget(timeoutMs: number): SupervisorApi {
  if (testSupervisorApi !== null) return testSupervisorApi;
  const normalizedTimeoutMs = supervisorTimeoutMs(timeoutMs);
  const cached = requestBudgetSupervisorApis.get(normalizedTimeoutMs);
  if (cached !== undefined) return cached;
  const api = createSupervisorApi({ timeoutMs: normalizedTimeoutMs });
  requestBudgetSupervisorApis.set(normalizedTimeoutMs, api);
  return api;
}

export function setSupervisorApiForTests(api: SupervisorApi): void {
  testSupervisorApi = api;
}

export function resetSupervisorApiForTests(): void {
  testSupervisorApi = null;
  defaultSupervisorApi = null;
  requestBudgetSupervisorApis.clear();
}

function supervisorTimeoutMs(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : SUPERVISOR_REQUEST_TIMEOUT_MS;
}

function withSupervisorTimeout(fetchImpl: typeof fetch, timeoutMs: number): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timeoutError = new SupervisorApiError(
      undefined,
      `pc supervisor request timed out after ${timeoutMs}ms`,
      undefined,
    );
    const parentSignal = requestSignal(input, init);
    if (parentSignal?.aborted) {
      controller.abort(parentSignal.reason);
    }
    const abortFromParent = (): void => controller.abort(parentSignal?.reason);
    parentSignal?.addEventListener('abort', abortFromParent, { once: true });

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<Response>((_resolve, reject) => {
      timeout = setTimeout(() => {
        controller.abort(timeoutError);
        reject(timeoutError);
      }, timeoutMs);
    });

    const request = new Request(input, { ...init, signal: controller.signal });
    const fetchPromise = fetchImpl(request);
    try {
      return await Promise.race([fetchPromise, timeoutPromise]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      parentSignal?.removeEventListener('abort', abortFromParent);
    }
  };
}

function requestSignal(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): AbortSignal | null {
  if (init?.signal !== undefined) return init.signal;
  return input instanceof Request ? input.signal : null;
}
