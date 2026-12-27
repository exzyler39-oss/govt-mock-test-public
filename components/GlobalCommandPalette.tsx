"use client";

import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import {
  formatNetworkErrorMessage,
  resilientFetch,
} from "@/lib/network-resilience";
import { paletteMorphSpring, spatialSpring } from "@/lib/spatial-motion";
import styles from "./GlobalCommandPalette.module.css";

type SearchItem = {
  id: string;
  kind: "page" | "exam" | "category" | "test";
  title: string;
  subtitle: string;
  description: string | null;
  href: string;
  examName?: string;
  contentCategory?: string | null;
  difficulty?: "easy" | "moderate" | "hard" | null;
  questionCount?: number | null;
  durationMinutes?: number | null;
  accessType?: "free" | "premium";
};

type SearchPayload = {
  items: SearchItem[];
  recommendedTests: SearchItem[];
};

type PaletteContextValue = {
  openPalette: (source?: HTMLElement | null) => void;
  preloadSearchData: () => void;
};

type SearchTab = "all" | "tests" | "pyqs";

const SEARCH_CACHE_MS = 120_000;
const SEARCH_STALE_MS = 15 * 60_000;
const SEARCH_STORAGE_KEY = "govt-mock-test:public-search:v1";
const RECENT_SEARCHES_KEY = "govt-mock-recent-searches";
const RECENT_SEARCH_CHANGE_EVENT = "govt-mock-recent-search-change";
export const COMMAND_SEARCH_LAYOUT_ID = "global-command-search";
const FILTER_LAYOUT_ID = "global-command-search-filter";
const tabs: Array<{ id: SearchTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "tests", label: "Mock Tests" },
  { id: "pyqs", label: "PYQs" },
];

let cachedSearch: { data: SearchPayload; cachedAt: number } | null = null;
let inFlightSearch: Promise<SearchPayload> | null = null;

const PaletteContext = createContext<PaletteContextValue | null>(null);

function isPyq(item: SearchItem) {
  return /pyq|previous[\s_-]*year|past[\s_-]*paper/i.test(
    item.contentCategory ?? "",
  );
}

function matchesSearch(item: SearchItem, query: string) {
  const searchText = [
    item.title,
    item.subtitle,
    item.examName,
    item.description,
    item.contentCategory,
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => searchText.includes(token));
}

function readRecentSearches(snapshot?: string): string[] {
  try {
    const stored: unknown = JSON.parse(
      snapshot ?? window.localStorage.getItem(RECENT_SEARCHES_KEY) ?? "[]",
    );
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (entry): entry is string =>
        typeof entry === "string" && isSafeRecentQuery(entry),
    );
  } catch {
    return [];
  }
}

function getRecentSearchSnapshot() {
  try {
    return window.localStorage.getItem(RECENT_SEARCHES_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function subscribeToRecentSearches(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(RECENT_SEARCH_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(RECENT_SEARCH_CHANGE_EVENT, onChange);
  };
}

function isSafeRecentQuery(value: string) {
  return (
    value.length > 1 &&
    value.length <= 60 &&
    !/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(value) &&
    !/(?:\+?\d[\s().-]*){8,}/.test(value)
  );
}

function saveRecentSearch(value: string) {
  const query = value.trim().replace(/\s+/g, " ");
  if (!isSafeRecentQuery(query)) return;
  try {
    const next = [
      query,
      ...readRecentSearches().filter(
        (recent) => recent.toLocaleLowerCase() !== query.toLocaleLowerCase(),
      ),
    ].slice(0, 8);
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(RECENT_SEARCH_CHANGE_EVENT));
  } catch (error) {
    console.error("Unable to save recent search:", error);
  }
}

function readStoredSearchPayload(): {
  data: SearchPayload;
  cachedAt: number;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SEARCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("cachedAt" in parsed) ||
      !("data" in parsed) ||
      typeof parsed.cachedAt !== "number"
    ) {
      window.localStorage.removeItem(SEARCH_STORAGE_KEY);
      return null;
    }
    if (Date.now() - parsed.cachedAt > SEARCH_STALE_MS) {
      window.localStorage.removeItem(SEARCH_STORAGE_KEY);
      return null;
    }
    const payload = parsed.data;
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("items" in payload) ||
      !Array.isArray(payload.items) ||
      !("recommendedTests" in payload) ||
      !Array.isArray(payload.recommendedTests)
    ) {
      return null;
    }
    return {
      data: payload as SearchPayload,
      cachedAt: parsed.cachedAt,
    };
  } catch {
    return null;
  }
}

function persistStoredSearchPayload(entry: {
  data: SearchPayload;
  cachedAt: number;
}) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SEARCH_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode restriction errors.
  }
}

function fetchFreshSearchData(): Promise<SearchPayload> {
  if (inFlightSearch) return inFlightSearch;

  const request = resilientFetch("/api/global-search", {
    headers: { Accept: "application/json" },
    timeoutMs: 12_000,
    retry: { maxRetries: 2, baseDelayMs: 450, maxDelayMs: 2500 },
  }).then(async (response) => {
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        typeof payload === "object" &&
        payload !== null &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : "Search is temporarily unavailable.";
      throw new Error(message);
    }
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("items" in payload) ||
      !Array.isArray(payload.items) ||
      !("recommendedTests" in payload) ||
      !Array.isArray(payload.recommendedTests)
    ) {
      throw new Error("Search returned an invalid response.");
    }
    const data = payload as SearchPayload;
    const entry = { data, cachedAt: Date.now() };
    cachedSearch = entry;
    persistStoredSearchPayload(entry);
    return data;
  });
  inFlightSearch = request;
  return request.finally(() => {
    if (inFlightSearch === request) inFlightSearch = null;
  });
}

async function loadSearchData(forceRefresh = false): Promise<SearchPayload> {
  if (!forceRefresh) {
    const current = cachedSearch ?? readStoredSearchPayload();
    if (current) {
      cachedSearch = current;
      const age = Date.now() - current.cachedAt;
      if (age <= SEARCH_CACHE_MS) {
        return current.data;
      }
      if (age <= SEARCH_STALE_MS) {
        void fetchFreshSearchData().catch(() => undefined);
        return current.data;
      }
    }
  }

  return fetchFreshSearchData();
}

function SearchIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className={styles.searchIcon}
    >
      <circle cx="10.8" cy="10.8" r="6.8" />
      <path d="m16 16 4.5 4.5" />
    </svg>
  );
}

function HighlightedText({
  text,
  query,
}: {
  text: string;
  query: string;
}) {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (tokens.length === 0) return text;
  const parts = text.split(new RegExp(`(${tokens.join("|")})`, "ig"));
  return parts.map((part, index) =>
    tokens.some((token) => new RegExp(`^${token}$`, "i").test(part)) ? (
      <mark className={styles.highlight} key={`${part}-${index}`}>
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function GlobalCommandPaletteProvider({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const previousPathnameRef = useRef(pathname);
  const [layoutSource, setLayoutSource] = useState<HTMLElement | null>(null);

  const preloadSearchData = useCallback(() => {
    void loadSearchData().catch((loadError: unknown) => {
      console.error("Unable to preload command-palette data:", loadError);
    });
  }, []);

  const openPalette = useCallback(
    (source?: HTMLElement | null) => {
      preloadSearchData();
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const origin =
        source ??
        document.querySelector<HTMLElement>("[data-command-search-origin]");
      setLayoutSource(origin?.isConnected ? origin : null);
      setOpen(true);
    },
    [preloadSearchData],
  );

  const closePalette = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => {
      const previous = returnFocusRef.current;
      if (previous?.isConnected) {
        previous.focus();
      } else {
        document
          .querySelector<HTMLElement>("#exam-catalog-search")
          ?.focus();
      }
    });
  }, []);

  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;
    setOpen(false);
    setLayoutSource(null);
  }, [pathname]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (
        event.isComposing ||
        event.repeat ||
        !(event.ctrlKey || event.metaKey) ||
        (event.ctrlKey && event.metaKey) ||
        event.key.toLocaleLowerCase() !== "k"
      ) {
        return;
      }
      event.preventDefault();
      if (open) return;
      openPalette();
    }

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [open, openPalette]);

  const contextValue = useMemo(
    () => ({ openPalette, preloadSearchData }),
    [openPalette, preloadSearchData],
  );

  return (
    <PaletteContext.Provider value={contextValue}>
      <div
        className={open ? `${styles.application} ${styles.applicationOpen}` : styles.application}
        inert={open}
        aria-hidden={open}
      >
        {children}
      </div>
      <CommandPalette
        open={open}
        onClose={closePalette}
        hasLayoutSource={Boolean(layoutSource?.isConnected)}
        onExitComplete={() => setLayoutSource(null)}
      />
    </PaletteContext.Provider>
  );
}

function CommandPalette({
  open,
  onClose,
  hasLayoutSource,
  onExitComplete,
}: {
  open: boolean;
  onClose: () => void;
  hasLayoutSource: boolean;
  onExitComplete: () => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState<SearchItem[]>([]);
  const [recommendedTests, setRecommendedTests] = useState<SearchItem[]>([]);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [tab, setTab] = useState<SearchTab>("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const resultRefs = useRef(new Map<string, HTMLButtonElement>());
  const recentSnapshot = useSyncExternalStore(
    subscribeToRecentSearches,
    getRecentSearchSnapshot,
    () => "[]",
  );
  const recentSearches = useMemo(
    () => readRecentSearches(recentSnapshot),
    [recentSnapshot],
  );

  useLayoutEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow =
        previousOverflow === "hidden" ? "" : previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open || items.length > 0 || error) return;
    let active = true;
    void loadSearchData(retryCount > 0)
      .then((payload) => {
        if (!active) return;
        setItems(payload.items);
        setRecommendedTests(payload.recommendedTests);
        setDataLoaded(true);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        console.error("Unable to load command-palette data:", loadError);
        setError(
          formatNetworkErrorMessage(
            loadError,
            "Search is temporarily unavailable. Check your connection and retry.",
          ),
        );
      })
    return () => {
      active = false;
    };
  }, [open, items.length, error, retryCount]);

  const filteredItems = useMemo(() => {
    const queryItems = deferredQuery.trim()
      ? items.filter((item) => matchesSearch(item, deferredQuery))
      : recommendedTests;
    return queryItems.filter((item) => {
      if (tab === "tests") return item.kind === "test" && !isPyq(item);
      if (tab === "pyqs") return item.kind === "test" && isPyq(item);
      return true;
    });
  }, [deferredQuery, items, recommendedTests, tab]);

  const selectedItem = filteredItems[selectedIndex] ?? null;
  const hasQuery = deferredQuery.trim().length > 0;

  useEffect(() => {
    if (!open || !selectedItem) return;
    resultRefs.current
      .get(selectedItem.id)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, selectedItem]);

  function navigateTo(item: SearchItem) {
    saveRecentSearch(query);
    onClose();
    router.push(item.href);
  }

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (filteredItems.length === 0) return;
      setSelectedIndex((current) =>
        event.key === "ArrowDown"
          ? (current + 1) % filteredItems.length
          : (current - 1 + filteredItems.length) % filteredItems.length,
      );
      return;
    }
    if (event.key === "Enter" && selectedItem) {
      event.preventDefault();
      navigateTo(selectedItem);
      return;
    }
    if (event.key === "Tab") {
      const focusable =
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function clearRecentSearches() {
    try {
      window.localStorage.removeItem(RECENT_SEARCHES_KEY);
      window.dispatchEvent(new Event(RECENT_SEARCH_CHANGE_EVENT));
    } catch (storageError) {
      console.error("Unable to clear recent searches:", storageError);
      setError("Recent searches could not be cleared.");
    }
  }

  return (
    <AnimatePresence initial={false} onExitComplete={onExitComplete}>
      {open && (
        <motion.div
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.144 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            className={styles.backdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.144 }}
            onClick={onClose}
            aria-hidden="true"
          />
          <motion.section
            ref={dialogRef}
            layoutId={
              hasLayoutSource ? COMMAND_SEARCH_LAYOUT_ID : undefined
            }
            transition={{
              layout: paletteMorphSpring,
              opacity: paletteMorphSpring,
              ...paletteMorphSpring,
            }}
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-label="Global search and command palette"
            aria-describedby="global-search-description"
            onKeyDown={handleDialogKeyDown}
            initial={
              hasLayoutSource
                ? { opacity: 1 }
                : { opacity: 0, scale: 0.97 }
            }
            animate={{ opacity: 1, scale: 1 }}
            exit={
              hasLayoutSource
                ? { opacity: 1 }
                : { opacity: 0, scale: 0.97 }
            }
          >
            <div className={styles.paletteContent}>
            <div className={styles.searchBar}>
              <SearchIcon />
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelectedIndex(0);
                }}
                placeholder="Search exams, mock tests, PYQs..."
                aria-label="Search exams, mock tests, PYQs, and pages"
                aria-controls="global-search-results"
                aria-expanded="true"
                aria-autocomplete="list"
                aria-activedescendant={
                  selectedItem ? `search-result-${selectedItem.id}` : undefined
                }
                autoComplete="off"
                spellCheck={false}
                className={styles.searchInput}
              />
              <span className={styles.escapeHint}>ESC</span>
              <button
                type="button"
                className={styles.closeButton}
                onClick={onClose}
                aria-label="Close search"
              >
                ×
              </button>
            </div>

            <p id="global-search-description" className={styles.srOnly}>
              Search available exams, categories, published tests, and pages.
              Use the arrow keys to select a result and Enter to open it.
            </p>

            <div className={styles.filters} role="tablist" aria-label="Search filters">
              {tabs.map((filter) => (
                <button
                  type="button"
                  key={filter.id}
                  role="tab"
                  aria-selected={tab === filter.id}
                  className={styles.filter}
                  onClick={() => {
                    setTab(filter.id);
                    setSelectedIndex(0);
                  }}
                >
                  {tab === filter.id && (
                    <motion.span
                      layoutId={FILTER_LAYOUT_ID}
                      className={styles.activeFilter}
                      transition={spatialSpring}
                    />
                  )}
                  <span>{filter.label}</span>
                </button>
              ))}
            </div>

            <div className={styles.content}>
              <div className={styles.resultsPane}>
                {!hasQuery && tab === "all" && recentSearches.length > 0 && (
                  <section className={styles.discoverySection}>
                    <div className={styles.sectionHeading}>
                      <h2>Recent searches</h2>
                      <button
                        type="button"
                        className={styles.textButton}
                        onClick={clearRecentSearches}
                      >
                        Clear
                      </button>
                    </div>
                    <div className={styles.recentList}>
                      {recentSearches.map((recent) => (
                        <button
                          type="button"
                          className={styles.recentItem}
                          key={recent}
                          onClick={() => {
                            setQuery(recent);
                            setTab("all");
                            setSelectedIndex(0);
                          }}
                        >
                          <span aria-hidden="true">↺</span>
                          {recent}
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {!hasQuery && tab === "all" && (
                  <div className={styles.sectionHeading}>
                    <h2>Available mock tests</h2>
                    <span className={styles.sectionNote}>Published tests</span>
                  </div>
                )}

                {open && !dataLoaded && !error && (
                  <div className="space-y-2 py-2" role="status" aria-label="Loading search index">
                    <span className="sr-only">Loading search…</span>
                    {Array.from({ length: 4 }, (_, index) => (
                      <div
                        key={index}
                        className="h-12 rounded-xl border border-white/10 bg-white/[0.04]"
                      />
                    ))}
                  </div>
                )}
                {error && (
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2" role="alert">
                    <p className={styles.error}>{error}</p>
                    <button
                      type="button"
                      className={styles.retryButton}
                      onClick={() => {
                        setError("");
                        setDataLoaded(false);
                        setRetryCount((count) => count + 1);
                      }}
                    >
                      Retry search
                    </button>
                  </div>
                )}
                {dataLoaded && !error && filteredItems.length === 0 && (
                  <p className={styles.status} role="status">
                    {hasQuery
                      ? "No matching results. Try another search."
                      : tab === "pyqs"
                        ? "No published PYQ tests are available yet."
                        : "No published mock tests are available yet."}
                  </p>
                )}

                <div
                  id="global-search-results"
                  className={styles.resultList}
                  role="listbox"
                  aria-label="Search results"
                  aria-busy={open && !dataLoaded && !error}
                >
                  {filteredItems.map((item, index) => (
                    <button
                      ref={(element) => {
                        if (element) resultRefs.current.set(item.id, element);
                        else resultRefs.current.delete(item.id);
                      }}
                      type="button"
                      role="option"
                      id={`search-result-${item.id}`}
                      aria-selected={selectedIndex === index}
                      data-result-id={item.id}
                      className={`${styles.result} ${selectedIndex === index ? styles.resultSelected : ""}`}
                      key={item.id}
                      onMouseEnter={() => setSelectedIndex(index)}
                      onFocus={() => setSelectedIndex(index)}
                      onClick={() => navigateTo(item)}
                    >
                      <span className={styles.resultIcon} aria-hidden="true">
                        {item.kind === "test"
                          ? isPyq(item)
                            ? "PYQ"
                            : "TEST"
                          : item.kind === "exam"
                            ? "EXAM"
                            : item.kind === "category"
                              ? "SET"
                              : "PAGE"}
                      </span>
                      <span className={styles.resultCopy}>
                        <span className={styles.resultTitle}>
                          <HighlightedText
                            text={item.title}
                            query={deferredQuery}
                          />
                        </span>
                        <span className={styles.resultSubtitle}>
                          {item.subtitle}
                        </span>
                      </span>
                      <span className={styles.resultMeta}>
                        {item.accessType === "premium" ? "Premium" : ""}
                        <span aria-hidden="true">↵</span>
                      </span>
                    </button>
                  ))}
                </div>
                <p className={styles.keyboardHint}>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd>
                  <span>to navigate</span>
                  <kbd>↵</kbd>
                  <span>to open</span>
                </p>
              </div>

              <aside className={styles.preview} aria-live="polite">
                {selectedItem ? (
                  <>
                    <span className={styles.previewEyebrow}>
                      {selectedItem.kind === "test"
                        ? isPyq(selectedItem)
                          ? "PREVIOUS YEAR QUESTION"
                          : "MOCK TEST"
                        : selectedItem.kind.toUpperCase()}
                    </span>
                    <h2 className={styles.previewTitle}>
                      {selectedItem.title}
                    </h2>
                    <p className={styles.previewSubtitle}>
                      {selectedItem.examName ?? selectedItem.subtitle}
                    </p>
                    {selectedItem.description && (
                      <p className={styles.previewDescription}>
                        {selectedItem.description}
                      </p>
                    )}
                    {error && (
                      <button
                        type="button"
                        className={styles.retryButton}
                        onClick={() => {
                          setError("");
                          setDataLoaded(false);
                          setRetryCount((count) => count + 1);
                        }}
                      >
                        Retry search
                      </button>
                    )}
                    {selectedItem.kind === "test" && (
                      <dl className={styles.previewFacts}>
                        <div>
                          <dt>Difficulty</dt>
                          <dd>{selectedItem.difficulty ?? "Not available yet"}</dd>
                        </div>
                        <div>
                          <dt>Questions</dt>
                          <dd>{selectedItem.questionCount ?? "Not available yet"}</dd>
                        </div>
                        <div>
                          <dt>Duration</dt>
                          <dd>
                            {selectedItem.durationMinutes
                              ? `${selectedItem.durationMinutes} min`
                              : "Not available yet"}
                          </dd>
                        </div>
                        <div>
                          <dt>Average score</dt>
                          <dd>Not available yet</dd>
                        </div>
                        <div>
                          <dt>AI insight</dt>
                          <dd>Not available yet</dd>
                        </div>
                      </dl>
                    )}
                    <button
                      type="button"
                      className={styles.openButton}
                      onClick={() => navigateTo(selectedItem)}
                    >
                      {selectedItem.kind === "test"
                        ? "View test details"
                        : "Open"}
                      <span aria-hidden="true">→</span>
                    </button>
                  </>
                ) : (
                  <div className={styles.previewEmpty}>
                    <SearchIcon />
                    <p>Search your exam prep library</p>
                    <span>Choose a result to preview it here.</span>
                  </div>
                )}
              </aside>
            </div>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function useGlobalCommandPalette() {
  const context = useContext(PaletteContext);
  if (!context) {
    throw new Error(
      "useGlobalCommandPalette must be used inside GlobalCommandPaletteProvider.",
    );
  }
  return context;
}
