import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { IvyNote, IvyResult, SyncState } from "./types";

/** Ivy itself, for opening it. The one place that says where it is. */
export const IVY_APP = "/Applications/Ivy.app";
/** The real binary, never a symlink: the hardened runtime kills a symlinked Ivy with SIGTRAP. */
const IVY_BINARY = `${IVY_APP}/Contents/MacOS/Ivy`;

/**
 * How long a call may take. Each class states its own timeout; none inherits one from somewhere
 * else (R9). A scan carries the window it is scanning, because its cost grows with it.
 */
export type IvyCallClass = "write" | "read" | { scan: number };

/** What `run()` was asked to do. Never a flat argv: an option name can only come from here (R1). */
export interface IvyCall {
  sub: string[];
  class?: IvyCallClass;
  /**
   * The `data` key this call's result is read from, when the operation requires one. A reply that
   * parses but does not carry it is not a result this operation can build (R10, E10.5).
   */
  produces?: string;
  positional?: string[];
  options?: IvyOptions;
}

/**
 * Ivy's option names, as a closed set. `sync`, `no-sync` and `json` are absent on purpose: an
 * option this extension must never emit cannot be emitted if there is no key for it (R1, R2).
 */
export interface IvyOptions {
  interest?: string;
  notes?: string;
  withTasks?: boolean;
  /** A token an earlier `changes` gave. */
  since?: string;
  /** The day a task was done, for `task complete`. */
  on?: string;
  /** Where `task move` puts a task: a day, "tomorrow" or "ideas". */
  to?: string;
}

/** Replaced in tests only; production never passes either (see ivy.test.ts). */
export interface IvyDeps {
  /** Spawn somewhere other than the real Ivy, so a test can produce a real failure. */
  binary?: string;
  exec?: (
    binary: string,
    args: string[],
    options: Record<string, unknown>,
  ) => Promise<{ stdout: string; stderr: string }>;
}

/**
 * Ivy's wire shape. Declared here, exported nowhere, and never returned to a caller: one module
 * owns it, so no command can walk `data.added[0]` for itself (R12, E12.3).
 */
interface IvyEnvelope {
  ok?: boolean;
  notes?: IvyNote[];
  data?: Record<string, unknown> & { access?: string };
  error?: { code?: string; message?: unknown; hint?: string };
  sync?: string;
}

/** What a child process left behind, however it ended. */
interface ChildReply {
  stdout: string;
  /** The exit code, or a spawn errno such as "ENOENT" when there was no child at all. */
  code: number | string | null;
  /**
   * The signal that killed the child, if one did. Read before the code: a killed child reports
   * `signal: "SIGTRAP"` with a null code, never 133 — that is the shell's 128+5 convention and it
   * never reaches a directly spawned child (R5, E5.1).
   */
  signal: string | null;
}

/**
 * Said once, here. Ivy cannot be asked to turn its own switch on, and no `defaults` key or
 * scripting hook sets it: only a human can, in that exact place (R8).
 */
const ACCESS_OFF: IvyResult<never> = {
  kind: "access-off",
  title: "Turn on Command-Line Access in Ivy › Settings › General",
  detail: "Until it is on, Ivy refuses every command from this extension.",
};

/**
 * Said once, here. Nothing in this wording may invite a retry: a retry creates a duplicate and
 * Ivy has no undo (R14, D22 A, quick-add E5.7).
 */
const UNCONFIRMED: IvyResult<never> = {
  kind: "unconfirmed",
  title: "Save unconfirmed.",
  detail: "Check Ivy before adding again.",
};

const UNREADABLE_REPLY = {
  title: "Ivy's reply could not be read.",
  detail: "Ivy answered, but not in a shape this extension understands.",
};

/** [estimated] A margin over the 8 s ceiling `ivy help sync` documents for a self-pushed change. */
const WRITE_TIMEOUT_MS = 15000;
/** [measured: 3 runs] 119/122/123 ms for 77 items, so this is a wide margin, stated not inherited. */
const READ_TIMEOUT_MS = 10000;
/** [measured] ~890 ms for 30 days and ~3.5 s for 120, so cost grows with the window. */
const SCAN_MS_PER_DAY = 30;
const SCAN_HEADROOM_MS = 2000;
/**
 * [estimated] Node's own default is 1 MiB, and R9's rule is that no call relies on a default
 * supplied by something else. 27 KB held 77 interests with their tasks, so 16 MiB is roughly a
 * 45,000-item ceiling; past it a child is killed and the reply looks unreadable for no stated
 * reason.
 */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;

/** A note is only a note if both its fields are strings; the container check proves neither. */
function toNotes(value: unknown): IvyNote[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (note): note is IvyNote =>
      typeof note === "object" &&
      note !== null &&
      typeof (note as IvyNote).code === "string" &&
      typeof (note as IvyNote).message === "string",
  );
}

/** The four values `ivy help sync` documents. Checked, never cast: a cast is not a check (R10). */
const SYNC_STATES: SyncState[] = ["app", "pushed", "pending", "off"];

/** Ivy's own: "they exit 3 (\"access-off\")". The one code that drives a whole result variant. */
const EXIT_ACCESS_OFF = 3;

const EXIT_MESSAGES: Record<number, string> = {
  7: "Ivy's data could not be opened.",
  8: "Saved on this Mac; iCloud sync failed.",
};

/**
 * What an exit code means when Ivy printed no envelope to explain itself. These are our words,
 * not Ivy's: Ivy says nothing at all on these paths (R5).
 */
function exitMessage(reply: ChildReply): { title: string; detail: string } {
  // A child Node killed reports a signal and a null code. "exit null" names nothing a reader
  // can act on, so the signal is described instead.
  if (reply.signal === "SIGTERM") {
    // The only signal this adapter causes: Node sends it when the timeout fires.
    return {
      title: "Ivy did not answer in time.",
      detail: "The command was still running when its time ran out.",
    };
  }
  if (reply.signal !== null) {
    return {
      title: "Ivy stopped before it answered.",
      detail: `The command was ended by ${reply.signal}.`,
    };
  }
  const code = reply.code;
  const known = typeof code === "number" ? EXIT_MESSAGES[code] : undefined;
  const unknown = `Ivy failed unexpectedly (exit ${code}). Try the same thing in Ivy.`;
  return { title: known ?? unknown, detail: "" };
}

/**
 * Ivy's `message` is not always one short line: a usage error is four, and an ambiguous id is one
 * line of 727 characters. The first line is the title and the rest is detail. Neither is capped —
 * a width belongs to whichever surface renders it, not to the adapter (R11, D15 A).
 */
function splitMessage(message: unknown): { title: string; detail: string } {
  const lines = String(message).split("\n");
  // The first line a reader can see: a message starting with a newline would otherwise make the
  // title an empty string, and the surface would show nothing at all.
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first === -1) return { title: String(message).trim(), detail: "" };
  return { title: lines[first], detail: lines.slice(first + 1).join("\n") };
}

/**
 * The three ways Ivy reports that Command-Line Access is off, in one place (R8).
 *
 * With no envelope the exit code is all there is, and `ivy help` states the rule: commands "run
 * only while Command-Line Access is on ... otherwise they exit 3". With an envelope, the envelope
 * decides (R4) — either Ivy's own `access-off` code, or `status`, the one subcommand that answers
 * either way and reports the switch in its data instead of refusing.
 */
function isAccessOff(
  call: IvyCall,
  reply: ChildReply,
  envelope?: IvyEnvelope,
): boolean {
  if (envelope === undefined) return reply.code === EXIT_ACCESS_OFF;
  if (envelope.error?.code === "access-off") return true;
  // `data.access` belongs to `status` alone (E8.1). Reading it on any reply would let a
  // successful write that happened to carry the field be reported as refused.
  return call.sub[0] === "status" && envelope.data?.access === "off";
}

/**
 * Valid JSON is not an envelope. A type declares what we expect; only a check establishes what the
 * binary returned, so every field a result is built from is checked before it is read (R10).
 */
function isEnvelope(value: unknown): value is IvyEnvelope {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as IvyEnvelope;
  if (typeof candidate.ok !== "boolean") return false;
  if (candidate.ok) return true;
  // A failure must say why, and say it in words: without a code there is nothing to branch on,
  // and without a message there is nothing to show but the word "undefined" (R6).
  return (
    typeof candidate.error?.code === "string" &&
    typeof candidate.error?.message === "string"
  );
}

/**
 * Did this reply carry the thing the operation said it would produce, in a shape it can read?
 * An empty array fails, and so does one whose first element is not an object — otherwise a
 * caller reading `added[0].interest.title` throws, which is the one path that defeats R10 while
 * stdout parses cleanly (R10, E10.5).
 */
function producedWhatItPromised(call: IvyCall, envelope: IvyEnvelope): boolean {
  if (call.produces === undefined) return true;
  const produced = envelope.data?.[call.produces];
  if (!Array.isArray(produced) || produced.length === 0) return false;
  return typeof produced[0] === "object" && produced[0] !== null;
}

function readEnvelope<Payload>(
  call: IvyCall,
  reply: ChildReply,
): IvyResult<Payload> {
  let envelope: unknown;
  try {
    envelope = JSON.parse(reply.stdout);
  } catch {
    // Access-off first: exit 3 means Ivy refused the whole command, so nothing was half-written
    // and the outcome is known. Anything else unreadable leaves a write's fate unknown (R14).
    if (isAccessOff(call, reply)) return ACCESS_OFF;
    if (call.class === "write") return UNCONFIRMED;
    return { kind: "unreadable", ...exitMessage(reply) };
  }
  if (!isEnvelope(envelope)) {
    // E8.6: access-off first here too. Exit 3 means Ivy refused the whole command, so the outcome
    // is known whether or not the reply parsed, and taking the write branch first cost the user
    // the one instruction they need on a first run.
    if (isAccessOff(call, reply)) return ACCESS_OFF;
    if (call.class === "write") return UNCONFIRMED;
    return { kind: "unreadable", ...UNREADABLE_REPLY };
  }
  if (isAccessOff(call, reply, envelope)) return ACCESS_OFF;
  if (envelope.ok === false) {
    return {
      kind: "error",
      code: String(envelope.error?.code),
      ...splitMessage(envelope.error?.message),
      hint:
        typeof envelope.error?.hint === "string"
          ? envelope.error.hint
          : undefined,
      notes: toNotes(envelope.notes),
    };
  }
  if (!producedWhatItPromised(call, envelope)) {
    // Only a write has a commit outcome to be uncertain about (R14, E14.3).
    return call.class === "write"
      ? UNCONFIRMED
      : { kind: "unreadable", ...UNREADABLE_REPLY };
  }

  const sync = SYNC_STATES.find((state) => state === envelope.sync);
  // Nested, not spread. `task show` returns an item flat in `data` carrying its own `notes`
  // **string**; spreading it would put that beside the envelope's `notes[]` and one would
  // silently overwrite the other, losing the item's note text. Nesting makes the collision
  // impossible rather than unlikely, and the discriminant cannot be set by the wire (D31 A, R12).
  const data =
    typeof envelope.data === "object" && envelope.data !== null
      ? envelope.data
      : {};
  return {
    kind: "ok",
    data: data as Payload,
    notes: toNotes(envelope.notes),
    sync,
  };
}

/**
 * The spawn was refused, so there is no Ivy on the other end and no envelope to read. These are
 * errnos from the operating system, never Ivy's exit codes (R3).
 */
function spawnRefusal(
  call: IvyCall,
  reply: ChildReply,
): IvyResult<never> | undefined {
  // The signal first: a child killed by one has a null code, so the code says nothing here.
  if (reply.signal === "SIGTRAP") {
    return {
      kind: "unreadable",
      title: "Ivy could not start, the binary path looks wrong.",
      detail: "Ivy must be called at its real path, never through a symlink.",
    };
  }
  const code = reply.code;
  if (code === "ENOENT") {
    return {
      kind: "not-installed",
      title: "Ivy isn't installed.",
      detail: "Get Ivy from the App Store, then try again.",
    };
  }
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    // The child ran and printed; only the collecting failed. For a write that leaves the
    // outcome unknown, unlike a refused launch (R14).
    if (call.class === "write") return UNCONFIRMED;
    return {
      kind: "unreadable",
      title: "Ivy's reply was too large to read.",
      detail: `The reply went past ${MAX_REPLY_BYTES / (1024 * 1024)} MB and was cut off.`,
    };
  }
  if (typeof code === "string") {
    return {
      kind: "unreadable",
      title: "Ivy could not be started.",
      detail: `The system refused the launch (${code}).`,
    };
  }
  return undefined;
}

/**
 * How long this call may take, in milliseconds. Every class states its own: nothing here relies
 * on a default supplied by Node, by `useExec` or by anything else (R9).
 */
function timeoutFor(callClass: IvyCallClass = "read"): number {
  if (callClass === "write") return WRITE_TIMEOUT_MS;
  if (callClass === "read") return READ_TIMEOUT_MS;
  return callClass.scan * SCAN_MS_PER_DAY + SCAN_HEADROOM_MS;
}

/**
 * `execFile`, never a shell and never a React hook: a `no-view` command has no React, and an
 * args array is what keeps a title of `Call Mom && open -a Calendar` a title (R1, R9).
 */
const runFile = promisify(execFile);

/**
 * What the deadline reports when it wins the race: the same shape Node's own timeout produces, so
 * one branch reads both and no caller learns which clock fired (E9.5).
 */
const TIMED_OUT: ChildReply = { stdout: "", code: null, signal: "SIGTERM" };

/** A rejection or a synchronous throw, read as what the child did. Never rethrown (R10). */
function asChildReply(failure: unknown): ChildReply {
  // A non-zero exit rejects, with whatever Ivy printed attached to the error.
  const ended = (
    typeof failure === "object" && failure !== null ? failure : {}
  ) as { stdout?: string; code?: number | string; signal?: string };
  return {
    stdout: String(ended.stdout ?? ""),
    code: ended.code ?? null,
    signal: ended.signal ?? null,
  };
}

/** Whatever the child printed and how it ended, whether it exited 0 or not. */
async function spawnIvy(call: IvyCall, deps: IvyDeps): Promise<ChildReply> {
  const exec = deps.exec ?? runFile;
  const limit = timeoutFor(call.class);
  let started: Promise<{ stdout: string; stderr: string }>;
  try {
    started = exec(deps.binary ?? IVY_BINARY, toArgv(call), {
      timeout: limit,
      maxBuffer: MAX_REPLY_BYTES,
    });
  } catch (failure) {
    // `execFile` throws synchronously, rather than rejecting, when it refuses the arguments
    // themselves: a NUL byte in a title gives ERR_INVALID_ARG_VALUE before any child exists.
    return asChildReply(failure);
  }
  // E9.6: close the child's stdin at once. Ivy reads stdin for a bare `-`, and an inherited open
  // pipe turned a note or title of `-` into a full timeout reported as an unconfirmed save for a
  // capture that never happened. `promisify` hands the child back on the promise it returns; an
  // injected `exec` has no child, which is why this is optional rather than asserted.
  (
    started as { child?: { stdin?: { end(): void } | null } }
  ).child?.stdin?.end();
  // Both arms of the race below resolve, so a failure arriving after the deadline has already
  // answered cannot surface as an unhandled rejection.
  const ran: Promise<ChildReply> = started.then(
    (reply) => ({ stdout: reply.stdout, code: 0, signal: null }),
    asChildReply,
  );
  // E9.5: Node's `timeout` is not a bound on its own. It sends one `killSignal` and then waits for
  // the child's `close`, so a child that ignores SIGTERM, or a grandchild holding the pipe, leaves
  // the promise pending indefinitely — measured at 20292 ms against a 2000 ms timeout. A `no-view`
  // command that never returns shows no message at all, and the user presses the hotkey again.
  // So the adapter keeps its own clock and reports the timeout itself (R9).
  let onDeadline: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<ChildReply>((resolve) => {
    onDeadline = setTimeout(() => resolve(TIMED_OUT), limit);
  });
  try {
    return await Promise.race([ran, deadline]);
  } finally {
    clearTimeout(onDeadline);
  }
}

/**
 * Ivy's flag for each option this extension may send. A table rather than a camelCase-to-kebab
 * rule, so no flag can be invented that Ivy does not have, and `IvyOptions`' closed key set makes
 * it exhaustive: adding a key without its flag fails to compile, which is what stops an option
 * being declared, typed, set and then silently dropped.
 */
const OPTION_FLAGS: Record<keyof IvyOptions, string> = {
  interest: "--interest",
  notes: "--notes",
  withTasks: "--with-tasks",
  since: "--since",
  on: "--on",
  to: "--to",
};

/**
 * The structured call becomes argv here and nowhere else, which is what makes "an option name can
 * only come from our own code" true for option *values*: a note whose text is literally
 * `--no-sync` is a value, not a flag (R1, E1.4). It is NOT yet true for positionals — see the
 * open question on an end-of-options `--` separator in the adapter map.
 */
function toArgv(call: IvyCall): string[] {
  const named: string[] = [];
  // Iterate the table, not the caller's object, so argv order never depends on key order.
  for (const key of Object.keys(OPTION_FLAGS) as (keyof IvyOptions)[]) {
    const value = call.options?.[key];
    if (value === undefined || value === false) continue;
    // `--opt=value`, never two tokens: Ivy takes the next token as the value and so swallows
    // any value beginning with a dash — `--notes "- ask about the crown"` is a usage error,
    // and a dash-bulleted note is the commonest note there is (D30 A).
    named.push(
      typeof value === "string"
        ? `${OPTION_FLAGS[key]}=${value}`
        : OPTION_FLAGS[key],
    );
  }
  const positional = call.positional ?? [];
  if (positional.length === 0) return [...call.sub, ...named, "--json"];
  // Everything after `--` is positional, so `--json` goes before it. Measured: with the
  // separator, `task show --json -- --version` answers "\"--version\" isn't an id" rather than
  // reading a flag, which is what makes a title of `--no-sync` a title (D30 A).
  return [...call.sub, ...named, "--json", "--", ...positional];
}

export async function run<Payload>(
  call: IvyCall,
  deps: IvyDeps = {},
): Promise<IvyResult<Payload>> {
  const reply = await spawnIvy(call, deps);
  return spawnRefusal(call, reply) ?? readEnvelope<Payload>(call, reply);
}
