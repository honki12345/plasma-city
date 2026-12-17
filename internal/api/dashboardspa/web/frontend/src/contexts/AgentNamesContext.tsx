import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { errorMessage } from 'gas-city-dashboard-shared';
import { getActiveCity } from '../api/cityBase';
import {
  buildAgentNameBook,
  EMPTY_AGENT_NAME_BOOK,
  isUnknownSessionIdentity,
  resolveMailParty,
  type AgentNameBook,
  type MailParty,
} from '../lib/agentNames';
import { reportClientError } from '../lib/clientErrorReporting';
import { listSupervisorAgents } from '../supervisor/agentReads';
import { listSupervisorSessionsAllStates } from '../supervisor/sessionReads';

// The agent name book (lib/agentNames: names without the pack prefix) for the whole app. Lazy like
// the ViewingAs alias list: nothing is fetched until a consumer calls
// ensure(). A failed read leaves the book empty, so mail falls back to the
// internal identities it showed before — the names are a nicety, never a
// blocker.

const COMPONENT = 'AgentNamesContext';
/** A new session's mail re-reads the book at most this often. */
const REFETCH_MIN_INTERVAL_MS = 30_000;

interface AgentNamesContextValue {
  book: AgentNameBook;
  /**
   * Load the book on first call; later calls re-read it (throttled) when one
   * of the given identities is a session it has not seen yet.
   */
  ensure: (identities?: ReadonlyArray<string>) => void;
}

const Context = createContext<AgentNamesContextValue>({
  book: EMPTY_AGENT_NAME_BOOK,
  ensure: () => undefined,
});

export async function fetchAgentNameBook(): Promise<AgentNameBook> {
  const [agents, sessions] = await Promise.all([
    listSupervisorAgents(),
    listSupervisorSessionsAllStates(),
  ]);
  return buildAgentNameBook(agents.items, sessions.items ?? []);
}

export function AgentNamesProvider({
  children,
  fetchBook = fetchAgentNameBook,
}: {
  children: ReactNode;
  /** Test seam. */
  fetchBook?: () => Promise<AgentNameBook>;
}) {
  const [book, setBook] = useState<AgentNameBook>(EMPTY_AGENT_NAME_BOOK);
  const bookRef = useRef<AgentNameBook>(EMPTY_AGENT_NAME_BOOK);
  const cityRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const lastFetchRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const fetchBookRef = useRef(fetchBook);
  fetchBookRef.current = fetchBook;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(() => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    lastFetchRef.current = Date.now();
    const city = getActiveCity();
    void fetchBookRef
      .current()
      .then((next) => {
        if (!mountedRef.current) return;
        cityRef.current = city;
        bookRef.current = next;
        setBook(next);
      })
      .catch((err: unknown) => {
        void reportClientError({
          component: COMPONENT,
          operation: 'load',
          message: errorMessage(err),
        });
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  }, []);

  const ensure = useCallback(
    (identities?: ReadonlyArray<string>) => {
      const last = lastFetchRef.current;
      if (last === null || cityRef.current !== getActiveCity()) {
        if (last === null || Date.now() - last >= 1_000) load();
        return;
      }
      if (Date.now() - last < REFETCH_MIN_INTERVAL_MS) return;
      const current = bookRef.current;
      if (identities?.some((raw) => isUnknownSessionIdentity(raw, current))) load();
    },
    [load],
  );

  const value = useMemo(() => ({ book, ensure }), [book, ensure]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * The agent name book; loads it on mount and re-reads it when `identities`
 * holds a session it has not seen.
 */
export function useAgentNames(identities?: ReadonlyArray<string>): {
  book: AgentNameBook;
  party: (raw: string) => MailParty;
} {
  const { book, ensure } = useContext(Context);
  const key = identities?.join('\n') ?? '';
  useEffect(() => {
    ensure(key.length === 0 ? undefined : key.split('\n'));
  }, [ensure, key]);
  const party = useCallback((raw: string) => resolveMailParty(raw, book), [book]);
  return { book, party };
}

/** Name lookups without triggering a load (for leaf components under a loader). */
export function useAgentNameBook(): AgentNameBook {
  return useContext(Context).book;
}
