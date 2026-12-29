import {
  type AgendaFailure,
  type AgendaReading,
  type AgendaRun,
  type ChangeToken,
  hasChanged,
  readAgenda,
} from "./agenda-read";

/** What the Agenda knows right now. `screenOf` in `agenda-view.ts` says what that looks like. */
export type AgendaState =
  | { kind: "loading" }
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
  /** After this no new call to Ivy starts, except those of a reading under way. */
  stop: () => void;
  tryAgain: () => void;
}

/** From the end of a reading or a check to the next check (R20). */
const CHECK_AFTER_MS = 3000;

/** One open Agenda. It starts empty every time and keeps nothing for the next one (E11.5). */
export function agendaControl(run: AgendaRun): AgendaControl {
  let state: AgendaState = { kind: "loading" };
  const listeners = new Set<() => void>();
  let isOpen = false;
  /** A reading or a check is under way. Set before the first `await`, so nothing can start beside it (E20.5). */
  let isBusy = false;
  let nextCheck: ReturnType<typeof setTimeout> | undefined;

  function show(next: AgendaState) {
    state = next;
    for (const listener of listeners) listener();
  }

  async function whileBusy(job: () => Promise<void>) {
    if (isBusy) return;
    isBusy = true;
    clearTimeout(nextCheck);
    try {
      await job();
    } finally {
      isBusy = false;
    }
    // Without a list there is no token to ask with. A failure waits for Try Again.
    if (isOpen && state.kind === "list") {
      const { token } = state.reading;
      nextCheck = setTimeout(
        () => void whileBusy(() => check(token)),
        CHECK_AFTER_MS,
      );
    }
  }

  async function read() {
    show(
      state.kind === "list"
        ? { ...state, readingAgain: true }
        : { kind: "loading" },
    );
    const answer = await readAgenda(run);
    show(
      answer.kind === "ok"
        ? { kind: "list", reading: answer, readingAgain: false }
        : { kind: "failed", failure: answer },
    );
  }

  async function check(token: ChangeToken) {
    const changed = await hasChanged(run, token);
    if (changed && isOpen) await read();
  }

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => {
      isOpen = true;
      void whileBusy(read);
    },
    stop: () => {
      isOpen = false;
      clearTimeout(nextCheck);
    },
    tryAgain: () => void whileBusy(read),
  };
}
