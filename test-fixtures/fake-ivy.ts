/**
 * An invented Ivy for the Agenda's tests: a function to pass in as `IvyDeps.exec`. It gets the finished argument list
 * and answers with Ivy's JSON from an invented dataset, the way `promisify(execFile)` would. Not a program, because
 * one reading makes 102 calls.
 *
 * Every task, interest and date in a dataset is made up. This repository is public.
 *
 * It copies Ivy 2.1.1 as measured on 2026-12-29. `src/agenda-real.test.ts` holds both to the same shapes.
 *
 * `task complete`, `task move` and `journal list` answer as measured by `src/agenda.live.test.ts` the same day, on
 * `[TEST]` tasks. Not measured, taken from Ivy's help: what `task add` and `task delete` reply, a `sync` other than
 * "app", and the refusal `day-later`. A guess beside what is measured is marked where it stands.
 */

export interface FakeTask {
  title: string;
  /** Made up when left out. */
  id?: string;
  /** "incomplete" when left out. */
  state?: string;
  /** Left out for an idea. */
  day?: string;
  /** The title of one of the dataset's interests, or its position in that list when two share a title. */
  interest?: string | number;
  supertask?: boolean;
  notes?: string;
  time?: string;
  repeat?: string;
  repeatAfter?: string;
  /** A date of a repeat Ivy only calculates: `day show` lists it, the index and the search do not know it. */
  calculated?: boolean;
  /** The moment the journal has it at once it is completed. `task show` does not tell it (measured). */
  doneAt?: string;
  /** A day that is done and still lists this task, although it went back to Ideas from there. */
  stillListedOn?: string;
}

export interface FakeDataset {
  /** 2026-12-29 when left out. Read afresh for every call, so a test can let Ivy's day turn. */
  today?: string;
  /** "planning" when left out. Read afresh for every call, so a test can end today during a reading. */
  dayState?: string;
  access?: "on" | "off";
  /** Whether Ivy itself runs, beside its command line. It does when left out. Read afresh for every call. */
  appRunning?: boolean;
  interests?: string[];
  tasks?: FakeTask[];
  /** Ivy's remarks, carried by every reply. */
  notes?: { code: string; message: string }[];
}

/** What to do differently for one command. */
export interface FakeBehaviour {
  /** Answer only when this resolves. */
  hold?: Promise<void>;
  /** End as Node reports a child it killed at the time limit. */
  timeOut?: boolean;
  /** Change the reply's `data` before it is sent. */
  edit?: (data: FakeData) => void;
  /** Ivy says no, in these words. */
  refuse?: { code: string; message: string; hint?: string };
  /** What the reply to a change says about where it went, instead of "app". */
  sync?: string;
  /** Remarks only this reply carries, instead of the dataset's. */
  notes?: FakeDataset["notes"];
  /** Runs right after the answer was taken from the dataset: a change made in Ivy during the reading. */
  after?: () => void;
}

// The tests spoil replies at any depth, which is the point of `edit`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FakeData = Record<string, any>;

export interface FakeIvy {
  exec: (
    binary: string,
    args: string[],
  ) => Promise<{ stdout: string; stderr: string }>;
  /** Every command so far, in the order they started, e.g. "day show 2026-12-29". */
  calls: string[];
  /** How many calls have ended. */
  ended: () => number;
  /** The most calls that ever ran at the same time. */
  mostAtOnce: () => number;
  /** From now on; an empty behaviour makes the command normal again. */
  on: (command: string, behaviour: FakeBehaviour) => void;
}

class IvyError extends Error {
  constructor(
    readonly exit: number,
    readonly code: string,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

const usage = (message: string) => new IvyError(2, "usage", message);

const notFound = () => new IvyError(4, "item-not-found", "Nothing matches.");

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);

const madeUpId = (kind: string, number: number) =>
  `${kind}0000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

/** Ivy finds titles that have, for each word of the query, a word beginning with it; `o` finds `Ö` too (measured). */
function hasWordBeginning(title: string, query: string): boolean {
  const plain = (text: string) =>
    text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const wordsOf = (text: string) =>
    plain(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== "");
  const words = wordsOf(title);
  return wordsOf(query).every((begins) =>
    words.some((word) => word.startsWith(begins)),
  );
}

export function fakeIvy(dataset: FakeDataset): FakeIvy {
  const today = () => dataset.today ?? "2026-12-29";
  const dayState = () => dataset.dayState ?? "planning";
  const tasks = dataset.tasks ?? [];
  const interests = (dataset.interests ?? []).map((title, index) => ({
    id: madeUpId("a", index + 1),
    title,
  }));

  const interestOf = ({ interest }: FakeTask) =>
    typeof interest === "number"
      ? interests[interest]
      : interests.find((each) => each.title === interest);

  const ids = new Set(interests.map((interest) => interest.id));
  tasks.forEach((task, index) => {
    task.id ??= madeUpId("b", index + 1);
    if (ids.has(task.id))
      throw new Error(`fake Ivy: id used twice: ${task.id}`);
    ids.add(task.id);
    if (task.interest !== undefined && !interestOf(task)) {
      throw new Error(`fake Ivy: no such interest: ${task.interest}`);
    }
  });

  /** An item as Ivy prints it: what a task does not have is left out, never null. */
  const item = (task: FakeTask, withDay: boolean) => ({
    id: task.id,
    title: task.title,
    state: task.state ?? "incomplete",
    supertask: task.supertask ?? false,
    day: withDay ? task.day : undefined,
    interest: interestOf(task),
    notes: task.notes,
    time: task.time,
    repeat: task.repeat,
    repeatAfter: task.repeatAfter,
  });
  const stored = () => tasks.filter((task) => !task.calculated);
  const isOpen = (task: FakeTask) =>
    (task.state ?? "incomplete") === "incomplete";

  /** As in Ivy, only the ids of stored tasks and of today's and tomorrow's dates of a repeat are known (measured). */
  const known = (id: string) => {
    const task = tasks.find((each) => each.id === id);
    const near = (day?: string) => day !== undefined && day <= nextDay(today());
    if (!task || (task.calculated && !near(task.day))) throw notFound();
    return task;
  };
  const dayNamed = (name: string) => {
    if (name === "today") return today();
    if (name === "tomorrow") return nextDay(today());
    if (name === "yesterday") {
      const yesterday = Date.parse(`${today()}T00:00:00Z`) - 86_400_000;
      return new Date(yesterday).toISOString().slice(0, 10);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(name)) return name;
    throw new IvyError(2, "invalid-day", "That isn't a day.");
  };
  let added = tasks.length;

  /** Every token given out so far. */
  const tokens: string[] = [];
  let lastSeen: string | undefined;
  /**
   * Another token whenever the dataset is not what it was the last time somebody asked. Not when only Ivy's day has
   * turned or its state has changed (Begin Day, Done for Today): whether the real one changes then is not known, and the
   * Agenda has to cope with one that does not (R20).
   */
  const currentToken = () => {
    const now = JSON.stringify(tasks);
    if (now !== lastSeen) tokens.push(`token-${tokens.length + 1}`);
    lastSeen = now;
    return tokens[tokens.length - 1];
  };

  const commands: Record<
    string,
    {
      flags: string[];
      /** A change: its reply says where it went. */
      changes?: boolean;
      answer: (
        positional: string[],
        option: (flag: string) => string | undefined,
      ) => FakeData;
    }
  > = {
    status: {
      flags: [],
      answer: () => {
        const always = {
          appRunning: dataset.appRunning ?? true,
          schema: 1,
          version: "Ivy 2.1.1",
        };
        if (dataset.access === "off") return { access: "off", ...always };
        return {
          access: "on",
          dayStart: "04:00",
          dayState: dayState(),
          today: today(),
          ...always,
        };
      },
    },
    changes: {
      flags: ["--since"],
      answer: (_, option) => {
        const since = option("--since");
        // As the real one does (measured): only a token it gave out itself is one.
        if (since !== undefined && !tokens.includes(since)) {
          throw new IvyError(2, "invalid-token", "That isn't a token.");
        }
        // The lists of what changed stay empty: the Agenda reads the token only.
        return {
          days: [],
          deleted: [],
          interests: [],
          sessions: [],
          tasks: [],
          token: currentToken(),
        };
      },
    },
    "interest list": {
      flags: ["--with-tasks"],
      answer: () => ({
        interests: interests.map((interest) => {
          const open = stored().filter(
            (task) => interestOf(task) === interest && isOpen(task),
          );
          return {
            ...interest,
            tasks: open.filter((task) => task.day).map((t) => item(t, true)),
            ideas: open.filter((task) => !task.day).map((t) => item(t, true)),
          };
        }),
      }),
    },
    "task search": {
      flags: [],
      answer: ([query]) => {
        if (!query) throw usage("Error: Missing expected argument '<query>'");
        return {
          results: stored()
            .filter((task) => hasWordBeginning(task.title, query))
            .map((task) => item(task, true)),
        };
      },
    },
    "task show": {
      flags: [],
      answer: ([id]) => item(known(id), true),
    },
    "task add": {
      flags: ["--on"],
      changes: true,
      answer: ([title], option) => {
        added += 1;
        const day = dayNamed(option("--on") ?? "today");
        const task: FakeTask = { id: madeUpId("c", added), title, day };
        tasks.push(task);
        return { added: [item(task, true)] };
      },
    },
    "task complete": {
      flags: ["--on"],
      changes: true,
      answer: ([id], option) => {
        // Measured: the task stays on its planned day, with and without `--on`, also a date of a repeat. The journal
        // has it on the day `--on` names, at 12:00, or without `--on` on today, at the time it was done.
        const task = known(id);
        const on = option("--on");
        if (on !== undefined) {
          if (dayNamed(on) > today()) {
            throw new IvyError(6, "day-later", "That day is still to come.");
          }
          // Measured for `--on=today` and `--on=yesterday`; the words are made up.
          if (task.day === today() && dayState() === "going") {
            throw new IvyError(6, "day-going", "Its day is going.");
          }
        }
        const doneAt = on
          ? `${dayNamed(on)}T12:00:00+01:00`
          : `${today()}T15:10:00+01:00`;
        Object.assign(task, { state: "completed", calculated: false, doneAt });
        // Measured: the reply does not say which day the task is on.
        return { changed: [item(task, false)] };
      },
    },
    // The fields are measured: an item in the journal has no day of its own.
    "journal list": {
      flags: ["--from", "--to"],
      answer: (_, option) => {
        const to = dayNamed(option("--to") ?? "today");
        const from = dayNamed(option("--from") ?? to);
        const done = tasks.flatMap((task) => {
          const day = task.doneAt?.slice(0, 10);
          return day && day >= from && day <= to ? [{ day, task }] : [];
        });
        const days = [...new Set(done.map((each) => each.day))].sort();
        return {
          days: days.reverse().map((day) => ({
            day,
            entries: done
              .filter((each) => each.day === day)
              .map(({ task }) => ({
                at: task.doneAt,
                kind: "task",
                item: item(task, false),
              })),
          })),
        };
      },
    },
    "task move": {
      flags: ["--to"],
      changes: true,
      answer: ([id], option) => {
        const task = known(id);
        const to = option("--to");
        if (to === undefined) throw usage("Error: Missing option '--to'");
        // Measured: a moved date keeps id, rule and time. In Ideas it loses its time, and planning it again does not
        // bring it back.
        if (to === "ideas")
          Object.assign(task, { day: undefined, time: undefined });
        else task.day = dayNamed(to);
        task.calculated = false;
        // Measured: these two names, and that no field of the task is among them. What they hold is a guess.
        return { moved: [id], to: task.day ?? "ideas" };
      },
    },
    "task delete": {
      flags: [],
      changes: true,
      answer: ([id]) => {
        const task = known(id);
        if (task.repeat) {
          Object.assign(task, { state: "canceled", calculated: false });
          return { canceled: [id], deleted: [] };
        }
        tasks.splice(tasks.indexOf(task), 1);
        return { canceled: [], deleted: [id] };
      },
    },
    "day show": {
      flags: [],
      answer: ([asked]) => {
        const day = dayNamed(asked ?? "today");
        return {
          day,
          isToday: day === today(),
          state: day === today() ? dayState() : "planning",
          items: tasks
            .filter((task) => task.day === day || task.stillListedOn === day)
            .map((task) => item(task, false)),
        };
      },
    },
  };

  function answer(args: string[]): { data: FakeData; sync?: string } {
    const end = args.indexOf("--");
    const named = end === -1 ? args : args.slice(0, end);
    const positional = end === -1 ? [] : args.slice(end + 1);
    const flags = named.filter((arg) => arg.startsWith("--"));
    const name = named.filter((arg) => !arg.startsWith("--")).join(" ");
    const command = commands[name];
    if (!command) throw new IvyError(2, "unknown-command", "Unknown command.");
    if (!flags.includes("--json")) throw usage("The fake only prints JSON.");
    for (const flag of flags.map((each) => each.split("=")[0])) {
      if (flag !== "--json" && !command.flags.includes(flag)) {
        throw usage(`Error: Unknown option '${flag}'`);
      }
    }
    if (dataset.access === "off" && name !== "status") {
      throw new IvyError(3, "access-off", "Command-Line Access is off.");
    }
    const option = (flag: string) =>
      flags.find((each) => each.startsWith(`${flag}=`))?.slice(flag.length + 1);
    return {
      data: command.answer(positional, option),
      sync: command.changes ? "app" : undefined,
    };
  }

  const calls: string[] = [];
  const behaviours = new Map<string, FakeBehaviour>();
  let running = 0;
  let most = 0;
  let ended = 0;

  /** The shape `promisify(execFile)` rejects with. */
  const childFailure = (left: {
    stdout: string;
    code: number | null;
    signal: string | null;
  }) =>
    Object.assign(new Error("Command failed: Ivy"), { stderr: "", ...left });

  async function exec(_binary: string, args: string[]) {
    const command = args
      .filter((arg) => arg !== "--json" && arg !== "--")
      .join(" ");
    const behaviour = behaviours.get(command) ?? {};
    calls.push(command);
    running += 1;
    most = Math.max(most, running);
    try {
      let reply: { stdout: string; exit: number };
      const notes = behaviour.notes ?? dataset.notes ?? [];
      try {
        if (behaviour.refuse) {
          const { code, message, hint } = behaviour.refuse;
          throw new IvyError(4, code, message, hint);
        }
        // Through JSON, so what is undefined is left out and nothing is shared with the dataset.
        const { data, sync } = JSON.parse(JSON.stringify(answer(args)));
        behaviour.edit?.(data);
        const envelope = {
          data,
          notes,
          ok: true,
          sync: behaviour.sync ?? sync,
        };
        reply = { stdout: JSON.stringify(envelope), exit: 0 };
      } catch (failure) {
        if (!(failure instanceof IvyError)) throw failure;
        const { code, message, hint, exit } = failure;
        const error = { code, message, hint };
        reply = { stdout: JSON.stringify({ error, notes, ok: false }), exit };
      }
      behaviour.after?.();
      // A real child never answers in the same tick, so calls overlap here as they do in life.
      await new Promise((resolve) => setImmediate(resolve));
      await behaviour.hold;
      if (behaviour.timeOut) {
        throw childFailure({ stdout: "", code: null, signal: "SIGTERM" });
      }
      if (reply.exit !== 0) {
        throw childFailure({
          stdout: reply.stdout,
          code: reply.exit,
          signal: null,
        });
      }
      return { stdout: reply.stdout, stderr: "" };
    } finally {
      running -= 1;
      ended += 1;
    }
  }

  return {
    exec,
    calls,
    ended: () => ended,
    mostAtOnce: () => most,
    on: (command, behaviour) => behaviours.set(command, behaviour),
  };
}
