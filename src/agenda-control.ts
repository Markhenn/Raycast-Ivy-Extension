import { dayPicked } from "./agenda-day";
import {
  type AgendaFailure,
  type AgendaReading,
  type AgendaRun,
  changeTask,
  checkAgenda,
  readAgenda,
} from "./agenda-read";
import {
  type Change,
  changedMeanwhile,
  IVY_NOT_OPENED,
  type Message,
  messageAfter,
  notChanged,
  notesMessage,
  type RowAction,
} from "./agenda-view";
import type { IvyNote } from "./lib/types";

/** What the Agenda knows right now. `screenOf` in `agenda-view.ts` says what that looks like. */
export type AgendaState =
  | { kind: "loading" }
  /** Stays until a reading works, also while the next ones are tried (E20.11). */
  | { kind: "failed"; failure: AgendaFailure }
  /** `busy`: a task is being changed or Ivy is read again, and these are the old rows until then (R20, E17.9). */
  | { kind: "list"; reading: AgendaReading; busy: boolean };

/** What the Agenda needs from Raycast, passed in because Raycast cannot load in a test. */
export interface AgendaRaycast {
  showMessage: (message: Message) => void;
  /** Rejects when it cannot be opened. */
  open: (link: string, app: string) => Promise<void>;
  /** Closes the window, and goes back to Raycast's main screen (E13.4). */
  closeWindow: () => Promise<void>;
}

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
  /**
   * Runs an action of a row. `picked` is what the date picker gave, for an action that asks for a day. Ignored while
   * another action runs, up to the end of the reading after it (E17.8).
   */
  press: (action: RowAction, picked?: Date | null) => void;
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
export function agendaControl(
  run: AgendaRun,
  raycast: AgendaRaycast,
): AgendaControl {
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
  /** Set before anything is awaited: React's state would come too late to stop a double press (E17.8). */
  let isActing = false;
  /** Ivy's remarks shown since the Agenda was opened (E5.6). */
  const notesShown = new Set<string>();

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
   * what a new opening, Try Again and an action need.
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
        ? { kind: "list", reading: answer, busy: false }
        : { kind: "failed", failure: answer },
    );
    // Whoever saw the list appear may have closed it.
    signal.throwIfAborted();
    if (answer.kind === "ok") showNewNotes(answer.notes);
  }

  /** Each remark once for as long as the Agenda is open, not again after every reading (E5.6). */
  function showNewNotes(notes: IvyNote[]) {
    const isNew = ({ code, message }: IvyNote) => {
      const key = JSON.stringify([code, message]);
      return !notesShown.has(key) && notesShown.add(key);
    };
    const newNotes = notes.filter(isNew);
    if (newNotes.length > 0) raycast.showMessage(notesMessage(newNotes));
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
    show({ kind: "list", reading, busy: true });
    await read(signal);
  }

  /** Runs one action. The next one can only start when this one has come to its end, whatever that is. */
  async function act(action: () => Promise<void>) {
    isActing = true;
    try {
      await action();
    } finally {
      isActing = false;
    }
  }

  /**
   * Changes the task, then reads everything again. One job, so no check runs beside it (E20.5) and the reading starts
   * after the change (E17.1).
   */
  function make({ task, call, done }: Change) {
    if (state.kind !== "list") {
      const failure = state.kind === "failed" ? state.failure : undefined;
      return raycast.showMessage(notChanged(task.title, failure));
    }
    const { reading } = state;
    // The list may have been read again since the action was drawn, behind an open date picker (E20.6).
    const now = reading.tasks.find(
      ({ id, day }) => id === task.id && day === task.day,
    );
    if (!now) return raycast.showMessage(changedMeanwhile(task.title));

    const job: Job = async (signal) => {
      show({ kind: "list", reading, busy: true });
      const result = await changeTask(run, call, signal);
      signal.throwIfAborted();
      const message = messageAfter(result, done, now.title);
      const isConfirmed = result.kind !== "unconfirmed";
      if (isConfirmed) raycast.showMessage(message);
      await read(signal);
      // It speaks of the list, so there has to be one, and it has to be new (E17.6).
      if (!isConfirmed && state.kind === "list") raycast.showMessage(message);
    };
    void act(() => begin(job));
  }

  async function openInIvy(link: string) {
    try {
      await raycast.open(link, "Ivy");
    } catch {
      if (isOpen) raycast.showMessage(IVY_NOT_OPENED);
      return;
    }
    // Closed meanwhile: the window that is open now may be another one.
    if (isOpen) await raycast.closeWindow();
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
      notesShown.clear();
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
    press: (action, picked = null) => {
      if (!isOpen || isActing) return;
      if (action.kind === "open") {
        void act(() => openInIvy(action.link));
      } else if (action.kind === "change") {
        make(action.change);
      } else {
        const day = dayPicked(picked);
        // Left without a date (E16.5).
        if (day) make(action.changeFor(day));
      }
    },
  };
}
