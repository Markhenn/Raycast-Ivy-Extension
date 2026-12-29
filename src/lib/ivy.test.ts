import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it, vi } from "vitest";

import type { Idea } from "./types";
import { run } from "./ivy";

/** Records what run() asked the child process layer to do, and answers with a canned reply. */
function recordingExec(stdout = '{"ok":true,"data":{},"notes":[]}') {
  const calls: {
    binary: string;
    args: string[];
    options: Record<string, unknown>;
  }[] = [];
  const exec = async (
    binary: string,
    args: string[],
    options: Record<string, unknown>,
  ) => {
    calls.push({ binary, args, options });
    return { stdout, stderr: "" };
  };
  return { calls, exec };
}

// Test list for module `lib` (src/lib/ivy.ts + src/lib/types.ts), layer 2.
// Spec: docs/specs/ivy-adapter.examples.md — 14 rules, 56 examples. Every test name starts with
// its example ID, which scripts/check-example-ids.sh enforces.
//
// Four examples make claims only a real write can settle (E1.2's storage half, E4.7, E4.8, E13.1).
// They live in ivy.live.test.ts and run from `npm run test:live` (D29 C).
//
// The seam, stated once here so each test can name its observation:
//   run(call, deps?) where deps = { exec?, binary? }, both for tests only and never passed in
//   production. `exec` receives (binary, args, options), so argv, the binary path and the spawn
//   options are observable without a process. `binary` points the real execFile at a fixture
//   script, so exit codes, signals, empty stdout and timeouts are produced by a real child rather
//   than by a hand-written error object.
// Why both: an injected exec alone would let a wrong idea about Node's error shape pass as green —
// the mistake the plan warns about. The fixture-script tests are the fidelity check on it.

/**
 * Answers the way `promisify(execFile)` does when the child exits non-zero: a rejected promise
 * carrying the exit code and whatever the child managed to print. The real-binary tests E6.1,
 * E6.3 and E8.3 are the check that this shape is faithful.
 */
function failingExec(
  stdout: string,
  code: number | string = 1,
  extra: Record<string, unknown> = {},
) {
  const calls: { binary: string; args: string[] }[] = [];
  const exec = async (binary: string, args: string[]) => {
    calls.push({ binary, args });
    throw Object.assign(new Error("Command failed: Ivy"), {
      code,
      stdout,
      stderr: "",
      killed: false,
      signal: null,
      ...extra,
    });
  };
  return { calls, exec };
}

/**
 * Runs the project's TypeScript compiler over one fixture in `type-tests/` and returns what it
 * reported. Those fixtures are outside `src/`, so `npm run typecheck` and `ray lint` ignore them:
 * they are *meant* not to compile, and that is the assertion.
 */
async function typeErrorsIn(fixture: string): Promise<string> {
  const tsc = join(process.cwd(), "node_modules", ".bin", "tsc");
  const args = [
    "--noEmit",
    "--strict",
    "--target",
    "ES2022",
    "--module",
    "commonjs",
    "--moduleResolution",
    "node",
    "--esModuleInterop",
    join("type-tests", fixture),
  ];
  try {
    const { stdout } = await promisify(execFile)(tsc, args);
    return stdout;
  } catch (failure) {
    return String((failure as { stdout?: string }).stdout ?? "");
  }
}

/**
 * The four tests below spawn the real binary. Without Ivy, or with Command-Line Access off,
 * they would otherwise report as assertion failures and a reader could not tell a regression
 * from the switch in CLAUDE.md's first gotcha.
 */
async function requireRealIvy(): Promise<void> {
  const status = await run<{ access: string }>({ sub: ["status"] });
  if (status.kind === "not-installed") {
    throw new Error(
      "precondition: Ivy is not installed at /Applications/Ivy.app — this test needs the real binary",
    );
  }
  if (status.kind === "access-off" || status.kind !== "ok") {
    throw new Error(
      "precondition: turn on Command-Line Access in Ivy › Settings › General — this test needs the real binary",
    );
  }
}

describe("ivy adapter", () => {
  // --- the structured call becomes argv (R1, R2) ---
  it("E2.1: run({ sub: ['status'] }) -> argv ['status', '--json']", async () => {
    const { calls, exec } = recordingExec();

    await run({ sub: ["status"] }, { exec });

    expect(calls[0].args).toEqual(["status", "--json"]);
  });
  it("E1.1: run({ sub: ['ideas','add'], positional: ['Buy milk'], options: {} }) -> binary /Applications/Ivy.app/Contents/MacOS/Ivy, argv ['ideas','add','Buy milk','--json'], and no shell option", async () => {
    const { calls, exec } = recordingExec();

    await run(
      { sub: ["ideas", "add"], positional: ["Buy milk"], options: {} },
      { exec },
    );

    expect(calls[0].binary).toBe("/Applications/Ivy.app/Contents/MacOS/Ivy");
    expect(calls[0].args).toEqual(["ideas", "add", "--json", "--", "Buy milk"]);

    // Every declared option reaches argv, not just the one an earlier cycle happened to need:
    // a key that `IvyOptions` declares but `toArgv` ignores is silently dropped, and the
    // structured-call assertions one layer up cannot see that.
    await run(
      {
        sub: ["ideas", "add"],
        positional: ["Call the dentist"],
        options: { interest: "Inbox" },
      },
      { exec },
    );
    expect(calls[1].args).toEqual([
      "ideas",
      "add",
      "--interest=Inbox",
      "--json",
      "--",
      "Call the dentist",
    ]);
    expect(calls[0].options).not.toHaveProperty("shell");
  });
  it("E1.6: run({ sub: ['changes'], options: { since: '<token>' } }) -> argv ['changes','--since=<token>','--json']", async () => {
    const { calls, exec } = recordingExec();

    await run({ sub: ["changes"], options: { since: "token-1" } }, { exec });

    expect(calls[0].args).toEqual(["changes", "--since=token-1", "--json"]);
  });

  it.each([
    ["complete", { on: "2026-12-28" }, "--on=2026-12-28"],
    ["move", { to: "2027-05-14" }, "--to=2027-05-14"],
  ])(
    "E1.7: run({ sub: ['task', '%s'], positional: ['<id>'], options: %o }) -> the day travels as %s",
    async (verb, options, flag) => {
      const { calls, exec } = recordingExec();

      await run(
        { sub: ["task", verb], positional: ["id-1"], options, class: "write" },
        { exec },
      );

      expect(calls[0].args).toEqual([
        "task",
        verb,
        flag,
        "--json",
        "--",
        "id-1",
      ]);
    },
  );

  it("E1.4: options { notes: '--no-sync' } -> argv ['ideas','add','Buy milk','--notes','--no-sync','--json']; no user value is scanned for flags", async () => {
    const { calls, exec } = recordingExec();

    await run(
      {
        sub: ["ideas", "add"],
        positional: ["Buy milk"],
        options: { notes: "--no-sync" },
      },
      { exec },
    );

    // One element, and the `=` form: as two tokens Ivy would take `--no-sync` for a flag of
    // its own and report a missing value (D30 A, measured).
    expect(calls[0].args).toEqual([
      "ideas",
      "add",
      "--notes=--no-sync",
      "--json",
      "--",
      "Buy milk",
    ]);
  });

  // --- a parsed envelope decides the outcome (R4, R6, R7, R11) ---
  it('E4.3: exit 0, {"data":{"sessions":[]},"notes":[],"ok":true} -> kind \'ok\' with data.sessions empty (reading: the payload is spread onto the result, per E12.1 and quick-add E5.1, so data.sessions is read as result.sessions)', async () => {
    const { exec } = recordingExec(
      '{"data":{"sessions":[]},"notes":[],"ok":true}',
    );

    const result = await run<{ sessions: unknown[] }>(
      { sub: ["session", "list"] },
      { exec },
    );

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.data.sessions).toEqual([]);
  });
  it("E4.1: exit 4, item-not-found envelope -> kind 'error', code 'item-not-found', title 'Nothing matches \"99999999\".', detail '', hint 'ivy day show, ivy ideas list'", async () => {
    const { exec } = failingExec(
      '{"error":{"code":"item-not-found","hint":"ivy day show, ivy ideas list","message":"Nothing matches \\"99999999\\"."},"ok":false}',
      4,
    );

    const result = await run({ sub: ["task", "show", "99999999"] }, { exec });

    expect(result.kind).toBe("error");
    if (result.kind !== "error") return;
    expect(result.code).toBe("item-not-found");
    expect(result.title).toBe('Nothing matches "99999999".');
    expect(result.detail).toBe("");
    expect(result.hint).toBe("ivy day show, ivy ideas list");
  });
  it("E11.1: a four-line usage message -> title is \"Error: Missing expected argument '<id>'\" and detail is the remaining three lines; neither is capped", async () => {
    // Measured from the real binary, Ivy 2.1.0 (432): `ivy task show --json` with no id.
    const { exec } = failingExec(
      '{"error": {"code": "usage", "message": "Error: Missing expected argument \'<id>\'\\nHelp:  <id>  The task or idea: its id, or 4 or more characters of it.\\nUsage: ivy task show <id> [--json] [--verbose] [--sync] [--no-sync]\\n  See \'ivy task show --help\' for more information."}, "notes": [], "ok": false}',
      2,
    );

    const result = await run({ sub: ["task", "show"] }, { exec });

    if (result.kind !== "error") throw new Error("expected an error result");
    expect(result.title).toBe("Error: Missing expected argument '<id>'");
    expect(result.detail).toBe(
      [
        "Help:  <id>  The task or idea: its id, or 4 or more characters of it.",
        "Usage: ivy task show <id> [--json] [--verbose] [--sync] [--no-sync]",
        "  See 'ivy task show --help' for more information.",
      ].join("\n"),
    );
  });

  // --- stdout says nothing, so the exit code decides (R5, R10) ---
  it("E5.2: exit 8, empty stdout -> message 'Saved on this Mac; iCloud sync failed.'", async () => {
    const { exec } = failingExec("", 8);

    const result = await run({ sub: ["day", "show"] }, { exec });

    expect(result.kind).toBe("unreadable");
    if (result.kind !== "unreadable") return;
    expect(result.title).toBe("Saved on this Mac; iCloud sync failed.");
  });
  it('E5.3: exit 7, empty stdout -> message "Ivy\'s data could not be opened."', async () => {
    const { exec } = failingExec("", 7);

    const result = await run({ sub: ["day", "show"] }, { exec });

    if (result.kind !== "unreadable") throw new Error("expected unreadable");
    expect(result.title).toBe("Ivy's data could not be opened.");
  });
  it("E5.4: exit 1, stdout 'Segmentation fault: 11' -> generic message naming the code, 'Ivy failed unexpectedly (exit 1). Try the same thing in Ivy.'", async () => {
    const { exec } = failingExec("Segmentation fault: 11", 1);

    const result = await run({ sub: ["day", "show"] }, { exec });

    if (result.kind !== "unreadable") throw new Error("expected unreadable");
    expect(result.title).toBe(
      "Ivy failed unexpectedly (exit 1). Try the same thing in Ivy.",
    );
  });

  // --- the spawn itself fails (R3, R5, R10) ---
  it("E3.1: binary path absent -> kind 'not-installed', message names Ivy and the App Store and contains neither 'ENOENT' nor '-2'", async () => {
    const result = await run(
      { sub: ["status"] },
      { binary: "/Applications/NoSuchIvy.app/Contents/MacOS/Ivy" },
    );

    expect(result.kind).toBe("not-installed");
    if (result.kind !== "not-installed") return;
    // The title alone is what a HUD shows (quick-add E6.2), so it stays one sentence; the
    // App Store pointer is detail. "message" in E3.1 is the two together.
    const message = `${result.title} ${result.detail}`;
    expect(result.title).toBe("Ivy isn't installed.");
    expect(message).toMatch(/App Store/);
    expect(message).not.toMatch(/ENOENT|-2/);
  });
  it("E10.2: the spawn rejects with EACCES -> a result whose message names EACCES, not a rejected promise", async () => {
    // Reading: an errno is not an exit status, so the message says Ivy could not be started and
    // names the errno, rather than reporting it as "exit EACCES".
    const { exec } = failingExec("", "EACCES");

    const result = await run({ sub: ["status"] }, { exec });

    expect(result.kind).not.toBe("ok");
    const shown = "title" in result ? `${result.title} ${result.detail}` : "";
    expect(shown).toMatch(/EACCES/);
    expect(shown).not.toMatch(/exit EACCES/);
  });
  it("E1.3: the binary reached through a symlink -> a real child dies on SIGTRAP with signal 'SIGTRAP' and code null; the signal is read before the code", async () => {
    // NOT spawned through a symlinked Ivy: doing that crashes the real Ivy and files a macOS
    // crash report on every run. What the adapter branches on is Node's error object, and this
    // fixture produces exactly the one a symlinked Ivy produces — verified by hand against the
    // real binary on 2026-11-30: code null, signal "SIGTRAP", empty stdout and stderr.
    const binary = join(process.cwd(), "test-fixtures", "dies-on-sigtrap.sh");

    const result = await run({ sub: ["status"] }, { binary });

    expect(result.kind).toBe("unreadable");
    if (result.kind !== "unreadable") return;
    expect(result.title).toBe(
      "Ivy could not start, the binary path looks wrong.",
    );
  });

  // --- Command-Line Access is off (R8, R4) ---
  it("E8.2: exit 3 with empty stdout -> kind 'access-off' (the lazy gate's primary path; nothing asks status first)", async () => {
    const { calls, exec } = failingExec("", 3);

    const result = await run(
      { sub: ["interest", "list"], options: { withTasks: true } },
      { exec },
    );

    expect(result.kind).toBe("access-off");
    // The boolean option reaches argv as a bare flag, or this call is not the one R8 describes.
    expect(calls[0].args).toEqual([
      "interest",
      "list",
      "--with-tasks",
      "--json",
    ]);
    if (result.kind !== "access-off") return;
    expect(result.title).toBe(
      "Turn on Command-Line Access in Ivy › Settings › General",
    );
  });
  it("E8.1: status returns exit 0 with ok true and data.access 'off' -> kind 'access-off', not an ok result", async () => {
    // Measured shape of `ivy status --json`, which is the one command documented to answer while
    // access is off. Fixture: only a human can flip that switch.
    const { exec } = recordingExec(
      '{"data":{"access":"off","appRunning":false,"schema":1,"version":"Ivy 2.1.0 (432)"},"notes":[],"ok":true}',
    );

    const result = await run({ sub: ["status"] }, { exec });

    expect(result.kind).toBe("access-off");
  });
  it("E4.4: exit 3 that does emit a full envelope -> access-off is recognised from error.code, not from the number 3", async () => {
    // `ivy help` names the code: "they exit 3 (\"access-off\")". Fixture, because only a human
    // can turn the switch off — but the code name is Ivy's own word, not ours.
    const { exec } = failingExec(
      '{"error":{"code":"access-off","hint":"Ivy › Settings › General","message":"Command-Line Access is off."},"notes":[],"ok":false}',
      3,
    );

    const result = await run({ sub: ["ideas", "list"] }, { exec });

    expect(result.kind).toBe("access-off");
  });

  // --- valid JSON of the wrong shape (R10) ---
  it("E10.3: stdout 'null' -> the envelope check rejects it; nothing reads .ok off null and the result says the reply could not be read", async () => {
    const { exec } = recordingExec("null");

    const result = await run({ sub: ["ideas", "list"] }, { exec });

    expect(result.kind).toBe("unreadable");
    if (result.kind !== "unreadable") return;
    expect(result.title).toBe("Ivy's reply could not be read.");

    // Valid JSON of another wrong shape: a string `data` would spread into {0:"h",1:"e",...}.
    const scattered = recordingExec('{"ok":true,"data":"hello","notes":[]}');
    const spread = await run({ sub: ["status"] }, { exec: scattered.exec });
    expect(spread).not.toHaveProperty("0");
  });
  it("E10.4: stdout '{\"ok\":false}' with no error key -> the envelope check rejects it; R6 never reads error.message off a missing object", async () => {
    const { exec } = failingExec('{"ok":false}', 1);

    const result = await run({ sub: ["ideas", "list"] }, { exec });

    // R6 must never read error.message off a missing object, so this is not an error result.
    expect(result.kind).toBe("unreadable");
    if (result.kind !== "unreadable") return;
    expect(result.title).toBe("Ivy's reply could not be read.");
  });

  // --- one timeout per call class (R9) ---
  it("E9.1: class 'write' -> spawn option timeout 15000", async () => {
    const { calls, exec } = recordingExec();

    await run(
      {
        sub: ["ideas", "add"],
        positional: ["Buy milk"],
        class: "write",
      },
      { exec },
    );

    // 15 s is [estimated]: a margin over the 8 s ceiling `ivy help sync` documents for a
    // self-pushed change. Chosen, not derived.
    expect(calls[0].options.timeout).toBe(15000);
  });
  it("E9.4: class 'read' -> spawn option timeout 10000, stated rather than inherited", async () => {
    const { calls, exec } = recordingExec();

    // [measured: this review, 3 runs] 119/122/123 ms for 77 items, so 10 s is a wide margin
    // stated here rather than inherited from a default somewhere else.
    await run(
      {
        sub: ["interest", "list"],
        options: { withTasks: true },
        class: "read",
      },
      { exec },
    );

    expect(calls[0].options.timeout).toBe(10000);
  });
  it("E9.2: a 30-day scan -> spawn option timeout 2900, from 30 x 30 + 2000", async () => {
    const { calls, exec } = recordingExec();

    // 30 x 30 + 2000. The measured cost of that scan is ~890 ms.
    await run({ sub: ["day", "list"], class: { scan: 30 } }, { exec });

    expect(calls[0].options.timeout).toBe(2900);
  });

  // --- a write, and what it is allowed to claim (R12, R13, R14) ---
  it("E12.1: a capture call, ok -> { kind: 'ok', added: [Idea], notes: [], sync: 'app' }; the Idea carries id, title and interest.title from data.added[0]", async () => {
    // Measured reply of `ivy ideas add "Call the dentist" --interest Inbox --json`, Ivy 2.1.0 (432).
    const { exec } = recordingExec(
      '{"data":{"added":[{"id":"01a2-aaa","interest":{"id":"01a2-bbb","title":"Inbox"},"kind":"task","notes":"","state":"incomplete","supertask":false,"title":"Call the dentist"}]},"notes":[],"ok":true,"sync":"app"}',
    );

    const result = await run<{ added: Idea[] }>(
      {
        sub: ["ideas", "add"],
        positional: ["Call the dentist"],
        options: { interest: "Inbox" },
        class: "write",
      },
      { exec },
    );

    if (result.kind !== "ok")
      throw new Error(`expected ok, got ${result.kind}`);
    expect(result.notes).toEqual([]);
    expect(result.sync).toBe("app");
    expect(result.data.added[0].id).toBe("01a2-aaa");
    expect(result.data.added[0].title).toBe("Call the dentist");
    expect(result.data.added[0].interest?.title).toBe("Inbox");

    // The discriminant is this module's, not the wire's: a `kind` inside Ivy's data cannot
    // displace it. Ivy does use `kind` on its own objects, so the collision is not imaginary.
    const spoofed = recordingExec(
      '{"data":{"added":[{"id":"x","title":"t","state":"incomplete","supertask":false}],"kind":"task"},"notes":[],"ok":true,"sync":"app"}',
    );
    const second = await run<{ added: Idea[] }>(
      { sub: ["ideas", "add"], class: "write", produces: "added" },
      { exec: spoofed.exec },
    );
    expect(second.kind).toBe("ok");
  });
  it('E10.5: a capture whose stdout is \'{"ok":true,"data":{"added":[]}}\' -> kind \'unconfirmed\', not a throw and not an error', async () => {
    const { exec } = recordingExec('{"ok":true,"data":{"added":[]}}');

    const result = await run<{ added: Idea[] }>(
      {
        sub: ["ideas", "add"],
        positional: ["Buy milk"],
        class: "write",
        produces: "added",
      },
      { exec },
    );

    // An empty `added` does not establish that nothing was stored, so this is not an error.
    expect(result.kind).toBe("unconfirmed");

    // Nor does an `added` whose element is not an item: `added[0].interest` would throw, which
    // is the exact path this example's text says the check exists to stop.
    const notAnItem = recordingExec(
      '{"ok":true,"data":{"added":["01a2-aaa"]}}',
    );
    const second = await run<{ added: Idea[] }>(
      {
        sub: ["ideas", "add"],
        positional: ["Buy milk"],
        class: "write",
        produces: "added",
      },
      { exec: notAnItem.exec },
    );
    expect(second.kind).toBe("unconfirmed");
  });
  it("E14.1: a capture call reaches its timeout -> kind 'unconfirmed'; nothing in the result invites a retry", async () => {
    // Measured shape of a real `execFile` timeout: killed true, signal SIGTERM, code null.
    // This adapter never kills a child itself, so `killed` means the timeout fired.
    const { exec } = failingExec("", null as unknown as number, {
      killed: true,
      signal: "SIGTERM",
    });

    const result = await run(
      {
        sub: ["ideas", "add"],
        positional: ["Buy milk"],
        class: "write",
        produces: "added",
      },
      { exec },
    );

    expect(result.kind).toBe("unconfirmed");
    if (result.kind !== "unconfirmed") return;
    expect(`${result.title} ${result.detail}`).not.toMatch(
      /again\?|retry|try again/i,
    );

    // The same timed-out reply on a READ is not unconfirmed: a read commits nothing. That
    // contrast is the whole of R14, and without it this test passes for the wrong reason.
    const asRead = await run(
      { sub: ["ideas", "list"], class: "read" },
      { exec },
    );
    expect(asRead.kind).toBe("unreadable");
    if (asRead.kind !== "unreadable") return;
    expect(asRead.title).not.toMatch(/exit null/);
  });
  it("E14.2: a capture call exits 0 with unparseable stdout -> kind 'unconfirmed', not R5's generic exit-code message", async () => {
    // Exit 0, but nothing readable: for a write the state is what matters, not the code.
    const { exec } = recordingExec("Ivy says something unexpected");

    const result = await run(
      {
        sub: ["ideas", "add"],
        positional: ["Buy milk"],
        class: "write",
        produces: "added",
      },
      { exec },
    );

    expect(result.kind).toBe("unconfirmed");
  });

  // --- the wire shape stays inside the adapter (R12) ---
  it("E12.3: types.ts exports Task, Idea, Interest, IvyNote and the result union, and importing the envelope type from outside lib/ivy.ts fails tsc", async () => {
    const reported = await typeErrorsIn("envelope-import.ts");

    expect(reported).toMatch(/error TS/);
    expect(reported).toContain(
      "declares 'IvyEnvelope' locally, but it is not exported",
    );

    // The positive half of the same claim: the domain types and the result union ARE
    // exported, so a file using all of them compiles clean.
    expect(await typeErrorsIn("domain-exports.ts")).toBe("");
  });

  describe("verification", () => {
    it("E10.1: exit 0, stdout 'not json at all' on a read -> a result, never a thrown SyntaxError; the generic message names exit 0 (map reading: nothing is known without an envelope)", async () => {
      const { exec } = recordingExec("not json at all");

      const result = await run(
        { sub: ["ideas", "list"], class: "read" },
        { exec },
      );

      // Reading from the map: nothing is known without an envelope, so the message names exit 0.
      if (result.kind !== "unreadable") throw new Error(`got ${result.kind}`);
      expect(result.title).toContain("exit 0");
    });
    it("E1.2: positional ['Call Mom && open -a Calendar'] -> one argv element and no shell option, so nothing can be executed [E1.1]", async () => {
      const { calls, exec } = recordingExec();

      await run(
        {
          sub: ["ideas", "add"],
          positional: ["Call Mom && open -a Calendar"],
          class: "write",
        },
        { exec },
      );

      // One element, so there is no shell to interpret `&&` and nothing to execute.
      expect(calls[0].args).toContain("Call Mom && open -a Calendar");
      expect(calls[0].args).toHaveLength(5);
      expect(calls[0].options).not.toHaveProperty("shell");
    });
    it("E1.5: options is a closed key set — `sync` is not a key, so passing it fails to compile [E1.1 introduced the closed IvyOptions interface]", async () => {
      const reported = await typeErrorsIn("sync-option.ts");

      expect(reported).toMatch(/error TS/);
      expect(reported).toContain("'sync' does not exist in type 'IvyOptions'");
    });
    it("E2.2: options { json: true } does not compile, so --json can never appear twice [E1.5]", async () => {
      const reported = await typeErrorsIn("json-option.ts");

      expect(reported).toMatch(/error TS/);
      expect(reported).toContain("'json' does not exist in type 'IvyOptions'");
    });
    it("E3.2: binary absent on a capture call -> the same 'not-installed' result as a read, not 'unconfirmed' [E3.1, E14.1]", async () => {
      const result = await run(
        {
          sub: ["ideas", "add"],
          positional: ["Buy milk"],
          class: "write",
          produces: "added",
        },
        { binary: "/Applications/NoSuchIvy.app/Contents/MacOS/Ivy" },
      );

      // A refused spawn is explicit: there was no Ivy, so nothing was written and nothing is
      // unknown. A write surface shows the same sentence as a read surface.
      expect(result.kind).toBe("not-installed");
    });
    it("E4.2: exit 2 carrying a full envelope -> treated as that envelope's error, never routed to the exit-code map [E4.1, E5.4]", async () => {
      const { exec } = failingExec(
        '{"error":{"code":"usage","message":"A task needs a title."},"notes":[],"ok":false}',
        2,
      );

      const result = await run({ sub: ["ideas", "add"] }, { exec });

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.code).toBe("usage");
      expect(result.title).toBe("A task needs a title.");
      // Not R5's exit-code map: nothing in the result mentions the number 2.
      expect(`${result.title} ${result.detail}`).not.toMatch(/exit 2/);
    });
    it("E4.5: exit 5 ambiguous-item, a 727-character single-line message and no hint -> title is the whole line, detail '', hint undefined [E4.1, E6.2, E11.1]", async () => {
      // Measured: 23 full ids inline, 727 characters, and no `hint` key at all.
      const ids = Array.from(
        { length: 23 },
        (_, i) =>
          `01a1db87-9b58-713f-${String(i).padStart(4, "0")}-aaaaaaaaaaaa`,
      ).join(", ");
      const message = `"01a1db87" matches ${ids}`
        .padEnd(727, ".")
        .slice(0, 727);
      expect(message).toHaveLength(727);
      const { exec } = failingExec(
        JSON.stringify({
          error: { code: "ambiguous-item", message },
          notes: [],
          ok: false,
        }),
        5,
      );

      const result = await run({ sub: ["task", "show", "01a1db87"] }, { exec });

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.code).toBe("ambiguous-item");
      expect(result.title).toBe(message);
      expect(result.title).toHaveLength(727);
      expect(result.detail).toBe("");
      expect(result.hint).toBeUndefined();
    });
    it("E4.6: real binary — usage, invalid-day, invalid-id and unknown-command all exit 2 and all reach the caller as error.code; nothing branches on the number 2 [E4.1]", async () => {
      await requireRealIvy();

      // All four read-only, all measured on Ivy 2.1.0 (432) the same day as this test.
      const probes: [string[], string][] = [
        [["task", "show"], "usage"],
        [["day", "show", "2026-11-99"], "invalid-day"],
        [["task", "show", "PER"], "invalid-id"],
        [["nosuchcommand"], "unknown-command"],
      ];

      for (const [sub, code] of probes) {
        const result = await run({ sub });
        if (result.kind !== "error")
          throw new Error(`${sub.join(" ")}: ${result.kind}`);
        expect(result.code).toBe(code);
        // Nothing anywhere in the result mentions the exit number these four share.
        expect(`${result.title} ${result.detail}`).not.toMatch(/exit 2\b/);
      }
    });
    it("E5.1: the SIGTRAP result's message is 'Ivy could not start, the binary path looks wrong.' [E1.3]", async () => {
      const binary = join(process.cwd(), "test-fixtures", "dies-on-sigtrap.sh");

      const result = await run({ sub: ["status"] }, { binary });

      if (result.kind !== "unreadable") throw new Error(`got ${result.kind}`);
      expect(result.title).toBe(
        "Ivy could not start, the binary path looks wrong.",
      );
      // Never 133: that is the shell's 128+5 convention and no spawned child reports it.
      expect(`${result.title} ${result.detail}`).not.toMatch(/133/);
    });
    it("E5.5: exit 6 with truncated stdout '{\"ok\":' -> the generic message naming 6, not a SyntaxError [E5.4, E10.1]", async () => {
      const { exec } = failingExec('{"ok":', 6);

      const result = await run({ sub: ["day", "start"] }, { exec });

      if (result.kind !== "unreadable") throw new Error(`got ${result.kind}`);
      expect(result.title).toContain("6");
    });
    it("E6.1: real binary — task show 99999999 exits 4 with item-not-found and its hint survives to the result, so the fixture in E4.1 is faithful [E4.1]", async () => {
      await requireRealIvy();

      const result = await run({ sub: ["task", "show", "99999999"] });

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.code).toBe("item-not-found");
      expect(result.title).toBe('Nothing matches "99999999".');
      expect(result.hint).toBe("ivy day show, ivy ideas list");
    });
    it("E6.2: exit 2, invalid-day envelope with no hint key -> kind 'error' with hint undefined, not an empty string [E4.1 read hint straight off the envelope]", async () => {
      const { exec } = failingExec(
        '{"error":{"code":"invalid-day","message":"\\"2026-11-99\\" isn\'t a day. Use today, tomorrow, yesterday or YYYY-MM-DD."},"notes":[],"ok":false}',
        2,
      );

      const result = await run(
        { sub: ["day", "show", "2026-11-99"] },
        { exec },
      );

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      // Absent, never "": a surface must be able to render no hint line at all.
      expect(result.hint).toBeUndefined();
      expect("hint" in result && result.hint === "").toBe(false);
    });
    it("E6.3: real binary — ideas add \"\" exits 2 with usage 'A task needs a title.' and creates nothing [E4.1, E6.2]", async () => {
      await requireRealIvy();

      const blankTitled = async () => {
        const listed = await run<{ groups: { ideas: { title: string }[] }[] }>({
          sub: ["ideas", "list"],
        });
        if (listed.kind !== "ok") throw new Error(`ideas list: ${listed.kind}`);
        return listed.data.groups
          .flatMap((group) => group.ideas)
          .filter((idea) => idea.title.trim() === "").length;
      };
      // Not a total count: this database syncs, so an arrival from another device between the
      // two reads would fail a total for a reason this example is not about.
      expect(await blankTitled()).toBe(0);

      const result = await run({
        sub: ["ideas", "add"],
        positional: [""],
        class: "write",
        produces: "added",
      });

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.code).toBe("usage");
      expect(result.title).toBe("A task needs a title.");
      expect(await blankTitled()).toBe(0);
    });
    it("E7.3: an ok:false envelope carries notes: [] -> the error result exposes notes as well as the error [E4.1 read notes on the failure path]", async () => {
      const note = { code: "sync-pending", message: "Not sent yet." };
      const { exec } = failingExec(
        JSON.stringify({
          error: { code: "item-not-found", message: "Nothing matches." },
          notes: [note],
          ok: false,
        }),
        4,
      );

      const result = await run({ sub: ["task", "show", "x"] }, { exec });

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.notes).toEqual([note]);
    });
    // Value: protects=toNotes drops entries that are not notes; fails_when=the filter is removed
    // so a non-note reaches result.notes; why_new=E7.1-E7.3 only pass well-formed notes;
    // seam=none; no_claim=Ivy has never been observed sending a malformed note (fixture only)
    // Added by /gstack-ship 2026-11-30 (coverage gate, D1 A).
    it("E7.4: ok true whose notes[] holds non-note entries -> each is dropped and only the well-formed note reaches the result [R10]", async () => {
      const note = {
        code: "calendar-not-authorized",
        message: "Calendar events are left out.",
      };
      const { exec } = recordingExec(
        JSON.stringify({
          data: { items: [] },
          // A number, a null, one missing `message`, one missing `code`. Ivy has never sent any
          // of these; the point is that a drifted reply cannot put a non-note on the result,
          // where `src/quick-add-logic.ts` would read `.message` off it.
          notes: [
            note,
            7,
            null,
            { code: "no-message" },
            { message: "no code" },
          ],
          ok: true,
        }),
      );

      const result = await run<{ items: unknown[] }>(
        { sub: ["day", "show"] },
        { exec },
      );

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.notes).toEqual([note]);
    });
    // Value: protects=run() returns inside its stated bound even when the child never answers;
    // fails_when=the adapter relies on Node's timeout alone, which waits for the child's close;
    // seam=none; no_claim=real Ivy ignoring SIGTERM is not reproduced here (injected exec)
    // Added by /gstack-ship 2026-11-30 (review finding, three readers).
    it("E9.5: a write whose child never answers -> unconfirmed from the adapter's own deadline, not a pending promise [R9]", async () => {
      vi.useFakeTimers();
      try {
        // Never settles, which is what a child ignoring SIGTERM looks like from here.
        const exec = () =>
          new Promise<{ stdout: string; stderr: string }>(() => {});

        const write = run({ sub: ["ideas", "add"], class: "write" }, { exec });
        const read = run({ sub: ["day", "show"], class: "read" }, { exec });
        await vi.advanceTimersByTimeAsync(15_000);

        expect((await write).kind).toBe("unconfirmed");
        const readResult = await read;
        if (readResult.kind !== "unreadable") {
          throw new Error(`got ${readResult.kind}`);
        }
        expect(readResult.title).toBe("Ivy did not answer in time.");
      } finally {
        vi.useRealTimers();
      }
    });
    // Value: protects=the child's stdin is closed so Ivy cannot block reading input;
    // fails_when=the inherited pipe is left open and a stdin-reading child runs to the deadline;
    // seam=none; no_claim=that Ivy still reads stdin for a bare dash (a fixture stands in for it)
    // Added by /gstack-ship 2026-11-30 (review finding, red team).
    it("E9.6: a child that reads stdin -> it gets EOF at once and the reply arrives, rather than running to the deadline [R9]", async () => {
      const result = await run<{ items: unknown[] }>(
        { sub: ["day", "show"], class: { scan: 0 } },
        { binary: join(process.cwd(), "test-fixtures", "reads-stdin.sh") },
      );

      // With stdin left open the fixture never prints and this is "unreadable" instead.
      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.data.items).toEqual([]);
    });
    // Value: protects=exit 3 reports access-off even when stdout parses as the wrong shape;
    // fails_when=the write branch is taken first and the setup instruction is replaced by
    // "Save unconfirmed"; seam=none; no_claim=none beyond protects
    // Added by /gstack-ship 2026-11-30 (review finding, outside voice).
    it("E8.6: exit 3 whose stdout is valid JSON but not an envelope -> access-off, not unconfirmed [E8.2 covers the empty-stdout half]", async () => {
      const { exec } = failingExec("null", 3);

      const result = await run(
        { sub: ["ideas", "add"], class: "write" },
        { exec },
      );

      expect(result.kind).toBe("access-off");
    });
    it("E7.1: exit 0, ok true with a calendar-not-authorized note -> kind 'ok', the day's items present AND notes carrying that note [E4.3 carried notes through]", async () => {
      const note = {
        code: "calendar-not-authorized",
        message:
          "Calendar events are left out: they're on in Ivy, but this process may not read them (see: ivy help status).",
      };
      const { exec } = recordingExec(
        JSON.stringify({ data: { items: [] }, notes: [note], ok: true }),
      );

      const result = await run<{ items: unknown[] }>(
        { sub: ["day", "show"] },
        { exec },
      );

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.data.items).toEqual([]);
      expect(result.notes).toEqual([note]);
    });
    it("E7.2: ok true with notes [] -> an ok result with no note [E7.1]", async () => {
      const { exec } = recordingExec(
        '{"data":{"items":[]},"notes":[],"ok":true}',
      );

      const result = await run({ sub: ["day", "show"] }, { exec });

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.notes).toEqual([]);
    });
    it("E8.3: real binary with access on — status returns ok with data.access 'on' and a dayState present (reading: the map's 'going' is one measured day's value, not an invariant) [E4.3]", async () => {
      await requireRealIvy();

      // Reading: the map's `dayState: "going"` was one measured day's value, not an invariant.
      // What the rule needs is that access reads "on" and a day state is present.
      const result = await run<{ access: string; dayState: string }>({
        sub: ["status"],
      });

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.data.access).toBe("on");
      expect(typeof result.data.dayState).toBe("string");
      expect(result.data.dayState.length).toBeGreaterThan(0);
    });
    it("E8.4: two run() calls in one process -> exactly two spawns, neither of them status; no cached boolean and no pre-flight [E8.1, E8.2]", async () => {
      const { calls, exec } = recordingExec();

      await run({ sub: ["ideas", "list"] }, { exec });
      await run({ sub: ["interest", "list"] }, { exec });

      // One spawn per requested subcommand, and no pre-flight: each call classifies access from
      // its own reply, so a switch flipped between the two is caught on the second (D19 A).
      expect(calls).toHaveLength(2);
      expect(calls.flatMap((call) => call.args)).not.toContain("status");
    });
    it("E8.5: no module outside lib/ivy.ts reaches child_process, so no command can skip the gate [E8.2]", async () => {
      // The gate is unforgettable by construction, not by convention: if no other production
      // module can reach a child process, no command can bypass run().
      const sources = await readdir(join(process.cwd(), "src"), {
        recursive: true,
        withFileTypes: true,
      });
      const reachers: string[] = [];
      for (const entry of sources) {
        if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
        if (entry.name.includes(".test.")) continue;
        const path = join(entry.parentPath, entry.name);
        const source = await readFile(path, "utf8");
        if (source.includes("child_process")) reachers.push(path);
      }

      expect(reachers.map((p) => p.split("/src/")[1])).toEqual(["lib/ivy.ts"]);
    });
    it("E9.3: a 120-day scan -> spawn option timeout 5600, from 120 x 30 + 2000 [E9.2]", async () => {
      const { calls, exec } = recordingExec();

      // 120 x 30 + 2000, the preference cap. The measured cost of that scan is ~3.5 s.
      await run({ sub: ["day", "list"], class: { scan: 120 } }, { exec });

      expect(calls[0].options.timeout).toBe(5600);
    });
    it("E11.2: a 727-character one-line message -> title is the whole line and detail is '' — the adapter caps nothing [E11.1]", async () => {
      const message = `"01a1db87" matches ${"0".repeat(708)}`;
      expect(message).toHaveLength(727);
      const { exec } = failingExec(
        JSON.stringify({
          error: { code: "ambiguous-item", message },
          notes: [],
          ok: false,
        }),
        5,
      );

      const result = await run({ sub: ["task", "show", "01a1db87"] }, { exec });

      // The adapter caps nothing (D15 A); the surface rendering it truncates to its own width.
      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.title).toBe(message);
      expect(result.detail).toBe("");
    });
    it("E11.3: 'A task needs a title.' -> title is the whole line and detail is '' [E11.1]", async () => {
      const { exec } = failingExec(
        '{"error":{"code":"usage","message":"A task needs a title."},"notes":[],"ok":false}',
        2,
      );

      const result = await run({ sub: ["ideas", "add"] }, { exec });

      if (result.kind !== "error") throw new Error(`got ${result.kind}`);
      expect(result.title).toBe("A task needs a title.");
      expect(result.detail).toBe("");
    });
    it("E12.2: exit 4 -> { kind: 'error', code, title, detail, hint, notes } and no caller reads `error` [E4.1, E7.3]", async () => {
      const { exec } = failingExec(
        '{"error":{"code":"interest-not-found","hint":"ivy interest list","message":"No interest matches \\"Inbux\\"."},"notes":[],"ok":false}',
        4,
      );

      const result = await run({ sub: ["ideas", "add"] }, { exec });

      expect(result).toEqual({
        kind: "error",
        code: "interest-not-found",
        title: 'No interest matches "Inbux".',
        detail: "",
        hint: "ivy interest list",
        notes: [],
      });
      // No caller reads the envelope: none of its keys survive onto the result.
      expect(result).not.toHaveProperty("error");
      expect(result).not.toHaveProperty("ok");
      expect(result).not.toHaveProperty("data");
    });
    it("E13.2: a write reply with sync 'pushed' -> the value reaches the result unchanged [E12.1]", async () => {
      const { exec } = recordingExec(
        '{"data":{"added":[{"id":"x","title":"t","state":"incomplete","supertask":false}]},"notes":[],"ok":true,"sync":"pushed"}',
      );

      const result = await run<{ added: Idea[] }>(
        { sub: ["ideas", "add"], class: "write", produces: "added" },
        { exec },
      );

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.sync).toBe("pushed");
    });
    it("E13.3: a write reply with sync 'pending' AND a note -> both reach the result [E12.1, E7.1]", async () => {
      // The one case R7 exists to surface: a success that has not left this Mac, and says so.
      const note = {
        code: "sync-pending",
        message: "Left for the next sync.",
      };
      const { exec } = recordingExec(
        JSON.stringify({
          data: {
            added: [
              { id: "x", title: "t", state: "incomplete", supertask: false },
            ],
          },
          notes: [note],
          ok: true,
          sync: "pending",
        }),
      );

      const result = await run<{ added: Idea[] }>(
        { sub: ["ideas", "add"], class: "write", produces: "added" },
        { exec },
      );

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.sync).toBe("pending");
      expect(result.notes).toEqual([note]);
    });
    it("E13.4: a write reply with sync 'off' -> the value reaches the result unchanged [E12.1]", async () => {
      const { exec } = recordingExec(
        '{"data":{"added":[{"id":"x","title":"t","state":"incomplete","supertask":false}]},"notes":[],"ok":true,"sync":"off"}',
      );

      const result = await run<{ added: Idea[] }>(
        { sub: ["ideas", "add"], class: "write", produces: "added" },
        { exec },
      );

      if (result.kind !== "ok") throw new Error(`got ${result.kind}`);
      expect(result.sync).toBe("off");
    });
    it("E14.3: a read exits 0 with unparseable stdout -> R5's generic message, NOT unconfirmed [E10.1, E14.2]", async () => {
      const { exec } = recordingExec("not an envelope");

      const result = await run(
        { sub: ["ideas", "list"], class: "read" },
        { exec },
      );

      // A read commits nothing, so retrying is free and there is nothing unknown to report.
      expect(result.kind).toBe("unreadable");
      expect(result.kind).not.toBe("unconfirmed");
    });
    it("E14.4: a capture returning an explicit error envelope -> kind 'error', never 'unconfirmed' [E4.1, E14.2]", async () => {
      const { exec } = failingExec(
        '{"error":{"code":"interest-not-found","hint":"ivy interest list","message":"No interest matches \\"Inbux\\"."},"notes":[],"ok":false}',
        4,
      );

      const result = await run(
        { sub: ["ideas", "add"], class: "write", produces: "added" },
        { exec },
      );

      // Only an explicit rejection establishes that nothing was created, which is why E14.1 and
      // E14.2 cannot share this outcome.
      expect(result.kind).toBe("error");
    });
  });
});
