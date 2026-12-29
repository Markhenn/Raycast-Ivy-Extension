/**
 * The domain types every caller of `lib/ivy.ts` sees. Ivy's envelope — the `ok` / `notes` /
 * `data` / `error` / `sync` wire shape — is deliberately not here and not exported anywhere
 * (R12, E12.3): one module owns it, and that module is `lib/ivy.ts`.
 */

/**
 * Where a change went. A write says so in a fourth top-level key of the envelope, and `pending`
 * is a success that has not left this Mac — which is why it carries a note (R13, `ivy help sync`).
 */
export type SyncState = "app" | "pushed" | "pending" | "off";

/** One of Ivy's interests: the thing an idea or task is filed under. */
export interface Interest {
  id: string;
  title: string;
}

/**
 * A captured thought with no day on it. Being an idea is readable from the reply itself: a fresh
 * idea has no `day` key, which is how an idea is told from a task (R2, quick-add E2.1).
 */
export interface Idea {
  id: string;
  title: string;
  notes?: string;
  state: string;
  supertask: boolean;
  interest?: Interest;
}

/** An idea that has been given a day. */
export interface Task extends Idea {
  day: string;
  /** A time of day, e.g. "14:00". */
  time?: string;
  /** The rule of a task that repeats on a schedule, e.g. "FREQ=WEEKLY;BYDAY=FR". */
  repeat?: string;
  /** How long after its completion a task comes back, e.g. "3w". */
  repeatAfter?: string;
}

/** A remark Ivy attaches to a reply. A successful call can be incomplete and says so here (R7). */
export interface IvyNote {
  code: string;
  message: string;
}

/**
 * The outcome of one call. A discriminated union, so a caller branches on `kind` and never on an
 * exit code, an errno or the envelope (R12).
 */
export type IvyResult<Payload> =
  | {
      kind: "ok";
      /**
       * The operation's own payload, nested rather than spread onto the result (D31 A). Ivy
       * returns an item flat in `data` with its own `notes` string, which a spread would put
       * in the same place as the envelope's `notes[]`; one would overwrite the other.
       */
      data: Payload;
      notes: IvyNote[];
      sync?: SyncState;
    }
  | IvyFailure
  | IvyUnreadable
  | IvyNotInstalled
  | IvyAccessOff
  | IvyUnconfirmed;

/** Ivy said no, in its own words. Callers branch on `code`, never on the exit number (R6). */
export interface IvyFailure {
  kind: "error";
  /** Ivy's own `error.code`, e.g. "item-not-found", "interest-not-found", "usage". */
  code: string;
  /** The first line of Ivy's message. Not capped: the surface rendering it owns its width (R11). */
  title: string;
  /** The rest of the message, empty when there was only one line. */
  detail: string;
  /** Ivy's own next step, when it sent one. Absent, never "" (E6.2). */
  hint?: string;
  notes: IvyNote[];
}

/**
 * Ivy sent no envelope this extension could read — nothing, or something that is not an envelope —
 * so the exit code supplies the message instead (R5). For a *write* this is not the outcome:
 * see the `unconfirmed` variant, because a write with no readable reply may still have landed.
 */
export interface IvyUnreadable {
  kind: "unreadable";
  title: string;
  detail: string;
}

/**
 * There was no child to talk to: the binary is not where it should be. The dotfiles wrapper's
 * exit 127 is gone and an errno must never surface (R3).
 */
export interface IvyNotInstalled {
  kind: "not-installed";
  title: string;
  detail: string;
}

/**
 * Command-Line Access is off in Ivy, so Ivy refused the whole command. Its own outcome rather than
 * an error message, because it is the one failure a user can fix and nothing else looks like it
 * (R8). Nothing was written: exit 3 means Ivy refused the command, not part of it.
 */
export interface IvyAccessOff {
  kind: "access-off";
  title: string;
  detail: string;
}

/**
 * A **write** whose reply never arrived or could not be read. Not an error: Ivy may well have
 * committed it, and the extension cannot know. Nothing built from this may invite a retry,
 * because a retry would create a duplicate and there is no undo (R14, D22 A).
 *
 * A read in the same state is `unreadable` instead — a read commits nothing, so retrying is free.
 */
export interface IvyUnconfirmed {
  kind: "unconfirmed";
  title: string;
  detail: string;
}
