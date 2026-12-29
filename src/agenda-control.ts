import {
  type AgendaFailure,
  type AgendaReading,
  type AgendaRun,
  checkAgenda,
  readAgenda,
} from "./agenda-read";

/** What the Agenda knows right now. `screenOf` in `agenda-view.ts` says what that looks like. */
export type AgendaState =
  | { kind: "loading" }
  /** Stays until a reading works, also while the next ones are tried (E20.11). */
  | { kind: "failed"; failure: AgendaFailure }
  /** `readingAgain`: Ivy changed, and these are the old rows until the new ones arrive (R20). */
  | { kind: "list"; reading: AgendaReading; readingAgain: boolean };

export interface AgendaControl {
  /** The same object until something changes, as React's `useSyncExternalStore` needs it. */
  state: () => AgendaState;
  /** Calls `listener` after every change of the state. Returns how to end that. */
  subscribe: (listener: () => void) => () => void;
  /** Reads Ivy, then keeps up with it until `stop`. */
  start: () => void;
  /** After this no new call to Ivy starts and the state stays as it is, whatever is still under way (E20.8). */
  stop: () => void;
  /** Reads at once instead of waiting for the next try. Does something only while a failure is on screen. */
  tryAgain: () => void;
}

/** A check or a reading. Throws once `signal` is aborted. */
type Job = (signal: AbortSignal) => Promise<void>;

/** From the end of a reading or a check to the next one (R20). */
const NEXT_AFTER_MS = 3000;
/** The longest wait while Ivy keeps failing. */
const NEXT_AFTER_AT_MOST_MS = 60_000;

/** 3, 6, 12, 24 and 48 seconds, then a minute each time (E20.11). */
function waitAfter(failuresInARow: number): number {
  const doubled = NEXT_AFTER_MS * 2 ** Math.max(0, failuresInARow - 1);
  return Math.min(doubled, NEXT_AFTER_AT_MOST_MS);
}

/** One open Agenda. It starts empty every time and keeps nothing for the next one (E11.5). */
export function agendaControl(run: AgendaRun): AgendaControl {
  let state: AgendaState = { kind: "loading" };
  const listeners = new Set<() => void>();
  let isOpen = false;
  /** Ends the job begun last. There is never more than one whose answer counts (E20.5). */
  let current = new AbortController();
  let nextJob: ReturnType<typeof setTimeout> | undefined;
  /**
   * Failures in a row, counted apart: a check that has kept failing beside a good list says nothing about how long to
   * wait after the first reading that fails (E20.14).
   */
  let failedReadings = 0;
  let failedChecks = 0;

  function show(next: AgendaState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function dropWhatRuns() {
    clearTimeout(nextJob);
    current.abort();
  }

  /**
   * Begins `job` in place of whatever is running or waiting, so what it finds out is newer than this moment. That is
   * what a new opening and Try Again need, and a reading after an action will (E17.1).
   */
  async function begin(job: Job) {
    dropWhatRuns();
    current = new AbortController();
    const { signal } = current;
    try {
      await job(signal);
      signal.throwIfAborted();
    } catch (failure) {
      if (signal.aborted) return;
      throw failure;
    }
    const failures = state.kind === "list" ? failedChecks : failedReadings;
    nextJob = setTimeout(() => void begin(keepUp), waitAfter(failures));
  }

  async function read(signal: AbortSignal) {
    const answer = await readAgenda(run, signal);
    signal.throwIfAborted();
    failedReadings = answer.kind === "ok" ? 0 : failedReadings + 1;
    show(
      answer.kind === "ok"
        ? { kind: "list", reading: answer, readingAgain: false }
        : { kind: "failed", failure: answer },
    );
  }

  /** What happens by itself: the list is checked and read again if need be, and a failure is tried again. */
  async function keepUp(signal: AbortSignal) {
    if (state.kind !== "list") return read(signal);
    const { reading } = state;
    const found = await checkAgenda(run, reading, signal);
    signal.throwIfAborted();
    // Counted although the reading may work: a check that fails every time would cause one every 3 seconds (E20.13).
    failedChecks = found === "failed" ? failedChecks + 1 : 0;
    if (found === "same") return;
    show({ kind: "list", reading, readingAgain: true });
    await read(signal);
  }

  function readFromScratch() {
    show({ kind: "loading" });
    void begin(read);
  }

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => {
      isOpen = true;
      readFromScratch();
    },
    stop: () => {
      isOpen = false;
      dropWhatRuns();
    },
    // The second of two quick presses finds the loading screen and does nothing (E2.8).
    tryAgain: () => {
      if (isOpen && state.kind === "failed") readFromScratch();
    },
  };
}
