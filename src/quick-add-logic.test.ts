import { describe, expect, it } from "vitest";

import { capture } from "./quick-add-logic";
import type { IvyCall } from "./lib/ivy";
import type { IvyNote, SyncState } from "./lib/types";
import type { CaptureRun } from "./quick-add-logic";

/** Records each call and answers with the replies given, in order. */
function recordingRun(...replies: Awaited<ReturnType<CaptureRun>>[]) {
  const calls: IvyCall[] = [];
  const run: CaptureRun = async (call) => {
    calls.push(call);
    const reply = replies[calls.length - 1];
    if (reply === undefined)
      throw new Error(`no reply for call ${calls.length}`);
    return reply;
  };
  return { calls, run };
}

/** A successful `ideas add` reply, as measured on Ivy 2.1.0 (432). */
function added(
  overrides: {
    title?: string;
    interest?: string;
    sync?: SyncState;
    notes?: IvyNote[];
  } = {},
): Awaited<ReturnType<CaptureRun>> {
  const interest = overrides.interest;
  return {
    kind: "ok",
    data: {
      added: [
        {
          id: "01a2-aaa",
          title: overrides.title ?? "Call the dentist",
          state: "incomplete",
          supertask: false,
          ...(interest === undefined
            ? {}
            : { interest: { id: "01a2-bbb", title: interest } }),
        },
      ],
    },
    notes: overrides.notes ?? [],
    sync: overrides.sync ?? "app",
  };
}

/** The measured `interest-not-found` reply: exit 4, and nothing is created. */
const interestNotFound = (
  code = "interest-not-found",
): Awaited<ReturnType<CaptureRun>> => ({
  kind: "error",
  code,
  title: 'No interest matches "Inbux".',
  detail: "",
  hint: "ivy interest list",
  notes: [],
});

/** A `run` that fails the test if it is called: the zero-call path must spawn nothing. */
const neverCalled: CaptureRun = async () => {
  throw new Error("run must not be called");
};

// Test list for src/quick-add-logic.ts, layer 1.
// Spec: docs/specs/quick-add.examples.md — 6 rules, 33 examples.
//
// The seam is `capture(input, run)` and nothing else. `run` is injected, so all three call paths
// — zero, one and two calls — are reachable with no Raycast import and no process (D18 A, D21 A).
//
// Examples that are properties of the manifest or of Raycast rather than of this function live in
// src/quick-add.test.ts (E3.6, E5.4, E6.4). E2.1 is a claim about Ivy's reply and lives in
// src/quick-add.live.test.ts.

describe("capture", () => {
  it("E1.3: title of spaces only -> HUD 'A task needs a title.' and run is never called", async () => {
    const outcome = await capture(
      { title: "   ", interest: "Inbox" },
      neverCalled,
    );

    // Ivy's own wording for this case, so one string serves both paths.
    expect(outcome.hud).toBe("A task needs a title.");
  });
  it("E1.6: the zero-call path -> capture returns without calling run at all", async () => {
    // The recorded run must be the one `capture` is given, or this assertion holds whatever
    // capture does. It is armed with a reply, so a call would have succeeded, not errored.
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: "   ", interest: "Inbox" }, run);

    expect(calls).toHaveLength(0);
  });
  it("E1.1: title 'Call the dentist', no notes -> one call, argv ideas add with --interest Inbox and no --notes", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: "Call the dentist", interest: "Inbox" }, run);

    expect(calls).toHaveLength(1);
    expect(calls[0].sub).toEqual(["ideas", "add"]);
    expect(calls[0].positional).toEqual(["Call the dentist"]);
    expect(calls[0].options).toEqual({ interest: "Inbox" });
    expect(calls[0].options).not.toHaveProperty("notes");
  });
  it("E1.7: the one-call path -> a title and a findable interest call run exactly once", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: "Call the dentist", interest: "Inbox" }, run);

    expect(calls).toHaveLength(1);
  });
  it("E1.2: notes 'ask about the crown' -> the call also carries notes in options", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture(
      {
        title: "Call the dentist",
        notes: "ask about the crown",
        interest: "Inbox",
      },
      run,
    );

    expect(calls[0].options).toEqual({
      interest: "Inbox",
      notes: "ask about the crown",
    });
  });
  it("E1.4: title ' Call the dentist ' -> trimmed to 'Call the dentist' before the call", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: " Call the dentist ", interest: "Inbox" }, run);

    expect(calls[0].positional).toEqual(["Call the dentist"]);
  });
  it("E1.5: notes of spaces only -> treated as empty; notes is left out of options rather than passed blank", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture(
      { title: "Call the dentist", notes: "   ", interest: "Inbox" },
      run,
    );

    // Left out of options rather than passed blank.
    expect(calls[0].options).toEqual({ interest: "Inbox" });
  });
  it("E2.2: title 'Call the dentist tomorrow' -> stored whole; no --on and no date parsed out of it", async () => {
    const { calls, run } = recordingRun(
      added({ title: "Call the dentist tomorrow", interest: "Inbox" }),
    );

    await capture(
      { title: "Call the dentist tomorrow", interest: "Inbox" },
      run,
    );

    expect(calls[0].positional).toEqual(["Call the dentist tomorrow"]);
    expect(calls[0].options).not.toHaveProperty("on");
    expect(calls[0].sub).not.toContain("--on");
  });
  it("E2.3: title 'Call the dentist #Household' -> '#Household' kept verbatim; the interest still comes from the preference", async () => {
    const { calls, run } = recordingRun(
      added({ title: "Call the dentist #Household", interest: "Inbox" }),
    );

    await capture(
      { title: "Call the dentist #Household", interest: "Inbox" },
      run,
    );

    expect(calls[0].positional).toEqual(["Call the dentist #Household"]);
    expect(calls[0].options).toEqual({ interest: "Inbox" });
  });
  it("E3.1: preference 'Inbox' -> options carry interest 'Inbox'", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: "Call the dentist", interest: "Inbox" }, run);

    expect(calls[0].options?.interest).toBe("Inbox");
  });
  it("E3.2: preference '(none)' -> no interest in options at all", async () => {
    const { calls, run } = recordingRun(added({}));

    await capture({ title: "Call the dentist", interest: "(none)" }, run);

    // Ivy then puts the idea at the top of Ideas. This keeps capturing without an interest
    // reachable now that the preference cannot be left unset.
    expect(calls[0].options).toEqual({});
    expect(calls[0].options).not.toHaveProperty("interest");
  });
  it("E4.1: any capture -> the call carries neither sync nor no-sync, which it cannot: IvyOptions has no such key", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: "Call the dentist", interest: "Inbox" }, run);

    // It could not carry one even if this function tried: IvyOptions has no such key (D20 A).
    expect(calls[0].options).not.toHaveProperty("sync");
    expect(calls[0].options).not.toHaveProperty("no-sync");
    expect(JSON.stringify(calls[0])).not.toContain("sync");
  });
  it("E4.2: any capture -> the call is class 'write', so the adapter gives it the 15 s timeout", async () => {
    const { calls, run } = recordingRun(added({ interest: "Inbox" }));

    await capture({ title: "Call the dentist", interest: "Inbox" }, run);

    // The adapter's write class, which its rule R9 pins to a 15 s spawn timeout.
    expect(calls[0].class).toBe("write");
  });
  it("E5.1: a successful capture under Inbox -> HUD 'Added to Inbox: Call the dentist', naming the interest from the result rather than the preference", async () => {
    const { run } = recordingRun(added({ interest: "Inbox" }));

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    // The interest is named from the result's own field, not from the preference, so a renamed
    // interest shows its current name.
    expect(outcome.hud).toBe("Added to Inbox: Call the dentist");
  });
  it("E5.2: a successful capture with no interest -> HUD 'Added to Ideas: Call the dentist'", async () => {
    const { run } = recordingRun(added({}));

    const outcome = await capture(
      { title: "Call the dentist", interest: "(none)" },
      run,
    );

    // "Ideas" because there is no interest to name: that is where Ivy puts it.
    expect(outcome.hud).toBe("Added to Ideas: Call the dentist");
  });
  it("E3.3: preference 'Inbux', first call interest-not-found -> a second call without interest, and the idea is created", async () => {
    const { calls, run } = recordingRun(interestNotFound(), added({}));

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbux" },
      run,
    );

    // The first call created nothing (the adapter's rule R14: only an explicit error
    // envelope establishes that), so the capture survives the stale
    // preference instead of being lost.
    expect(calls[1].options).not.toHaveProperty("interest");
    expect(outcome.hud).toContain("Call the dentist");
  });
  it("E1.8: the two-call path -> run is called twice, the second time with no interest in options", async () => {
    const { calls, run } = recordingRun(interestNotFound(), added({}));

    await capture({ title: "Call the dentist", interest: "Inbux" }, run);

    expect(calls).toHaveLength(2);
    expect(calls[0].options).toEqual({ interest: "Inbux" });
    expect(calls[1].options).toEqual({});
  });
  it("E5.3: the retry succeeds -> HUD 'Added to Ideas (interest \"Inbux\" not found): Call the dentist', warning ahead of the title", async () => {
    const { run } = recordingRun(interestNotFound(), added({}));

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbux" },
      run,
    );

    // The warning sits ahead of the title so a long title cannot hide it.
    expect(outcome.hud).toBe(
      'Added to Ideas (interest "Inbux" not found): Call the dentist',
    );
  });
  it("E3.4: an ambiguous-interest reply -> the same retry and the same HUD wording, keyed on error.code not on the exit number", async () => {
    const { calls, run } = recordingRun(
      interestNotFound("ambiguous-interest"),
      added({}),
    );

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbux" },
      run,
    );

    expect(calls).toHaveLength(2);
    expect(outcome.hud).toBe(
      'Added to Ideas (interest "Inbux" not found): Call the dentist',
    );
  });
  it("E3.5: the retry returns an explicit error -> the HUD carries Ivy's own message from the second attempt", async () => {
    const { run } = recordingRun(interestNotFound(), {
      kind: "error",
      code: "usage",
      title: "A task needs a title.",
      detail: "",
      notes: [],
    });

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbux" },
      run,
    );

    // Nothing was created — an explicit error envelope, per the adapter's rule R14 — and
    // the HUD carries Ivy's own message from the
    // second attempt rather than the first.
    expect(outcome.hud).toBe("A task needs a title.");
  });
  // Value: protects=capture makes no second call when no interest was sent; fails_when=the
  // options.interest guard is dropped and the retry repeats identical arguments;
  // why_new=E3.3-E3.5 always set an interest; seam=none; no_claim=none beyond protects
  // Added by /gstack-ship 2026-11-30 (coverage gate, D1 A).
  it("E3.7: preference '(none)' and Ivy still rejects the interest -> exactly one call, Ivy's own message, no '(none)' warning", async () => {
    const { calls, run } = recordingRun(interestNotFound(), added({}));

    const outcome = await capture(
      { title: "Call the dentist", interest: "(none)" },
      run,
    );

    // No `--interest` was sent, so there is nothing a second call could drop. Retrying would
    // repeat identical arguments and blame a preference the user chose on purpose.
    expect(calls).toHaveLength(1);
    expect(outcome.hud).toBe('No interest matches "Inbux".');
    expect(outcome.hud).not.toContain("(none)");
  });
  it("E5.5: success with sync 'pending' -> HUD 'Added to Inbox (this Mac only): Call the dentist' plus Ivy's note", async () => {
    const note = {
      code: "sync-pending",
      message: "Left for the next sync.",
    };
    const { run } = recordingRun(
      added({ interest: "Inbox", sync: "pending", notes: [note] }),
    );

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    // Without this branch the HUD would assert a sync that did not happen.
    expect(outcome.hud).toBe(
      "Added to Inbox (this Mac only): Call the dentist",
    );
    expect(outcome.note).toBe("Left for the next sync.");
  });
  it("E5.6: success with sync 'pushed' -> the HUD reads as E5.1, because the change did reach iCloud", async () => {
    const { run } = recordingRun(added({ interest: "Inbox", sync: "pushed" }));

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    // The change did reach iCloud, so there is nothing extra to tell.
    expect(outcome.hud).toBe("Added to Inbox: Call the dentist");
  });
  it("E4.3: success with sync 'app' -> the plain HUD; Ivy itself sends the change [measured: ~82 ms with Ivy open]", async () => {
    const { run } = recordingRun(added({ interest: "Inbox", sync: "app" }));

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    // [measured] ~82 ms with Ivy open, and Ivy itself sends the change to iCloud.
    expect(outcome.hud).toBe("Added to Inbox: Call the dentist");
  });
  it("E5.7: an unconfirmed result -> HUD 'Save unconfirmed. Check Ivy before adding again.' with no destination, no title and nothing inviting a retry", async () => {
    const { run } = recordingRun({
      kind: "unconfirmed",
      title: "Save unconfirmed.",
      detail: "Check Ivy before adding again.",
    });

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    // No destination and no title: neither is known to have been stored. Nothing here may
    // invite a retry, because a retry creates a duplicate and Ivy has no undo.
    expect(outcome.hud).toBe(
      "Save unconfirmed. Check Ivy before adding again.",
    );
    expect(outcome.hud).not.toContain("Call the dentist");
    expect(outcome.hud).not.toMatch(/again\?|retry|try again/i);
  });
  it("E5.8: interest not found AND sync pending -> HUD 'Added to Ideas (interest \"Inbux\" not found, this Mac only): Call the dentist'", async () => {
    const { run } = recordingRun(
      interestNotFound(),
      added({ sync: "pending" }),
    );

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbux" },
      run,
    );

    // Both conditions arise on one capture, and the fixed order means neither is lost.
    expect(outcome.hud).toBe(
      'Added to Ideas (interest "Inbux" not found, this Mac only): Call the dentist',
    );
  });
  it("E5.9: a 300-character title with E5.8's conditions -> the status part survives whole and the title alone is cut to 120 characters with an ellipsis", async () => {
    const longTitle = "x".repeat(300);
    const { run } = recordingRun(
      interestNotFound(),
      added({ sync: "pending" }),
    );

    const outcome = await capture({ title: longTitle, interest: "Inbux" }, run);

    // The adapter caps nothing (D15 A); this is the HUD applying its own width. Reading: the
    // 120 characters are the title's, so the status part survives whole either way.
    const [status, shown] = outcome.hud.split(": ");
    expect(status).toBe(
      'Added to Ideas (interest "Inbux" not found, this Mac only)',
    );
    expect(shown).toHaveLength(120);
    expect(shown.endsWith("…")).toBe(true);

    // The boundary itself: 120 passes through whole, 121 comes back as 119 plus an ellipsis.
    const exact = await capture(
      { title: "y".repeat(120), interest: "(none)" },
      recordingRun(added({})).run,
    );
    expect(exact.hud.endsWith(`: ${"y".repeat(120)}`)).toBe(true);
    const overBy1 = await capture(
      { title: "z".repeat(121), interest: "(none)" },
      recordingRun(added({})).run,
    );
    expect(overBy1.hud.endsWith(`: ${"z".repeat(119)}…`)).toBe(true);
  });
  it("E6.1: an access-off result -> HUD 'Turn on Command-Line Access in Ivy › Settings › General' and no exit code on screen", async () => {
    const { run } = recordingRun({
      kind: "access-off",
      title: "Turn on Command-Line Access in Ivy › Settings › General",
      detail: "Until it is on, Ivy refuses every command from this extension.",
    });

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    expect(outcome.hud).toBe(
      "Turn on Command-Line Access in Ivy › Settings › General",
    );
    expect(outcome.hud).not.toMatch(/exit|\b3\b/);
  });
  it("E6.2: a not-installed result -> HUD 'Ivy isn't installed.'", async () => {
    const { run } = recordingRun({
      kind: "not-installed",
      title: "Ivy isn't installed.",
      detail: "Get Ivy from the App Store, then try again.",
    });

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    expect(outcome.hud).toBe("Ivy isn't installed.");
  });
  it("E6.3: access off -> the ideas add call IS made and comes back access-off; nothing is half-written and no pre-flight ran", async () => {
    const { calls, run } = recordingRun({
      kind: "access-off",
      title: "Turn on Command-Line Access in Ivy › Settings › General",
      detail: "Until it is on, Ivy refuses every command from this extension.",
    });

    const outcome = await capture(
      { title: "Call the dentist", interest: "Inbox" },
      run,
    );

    // The gate is lazy (D19 A): the ideas add call is made and comes back access-off. Nothing
    // is half-written, because exit 3 means Ivy refused the whole command.
    expect(calls).toHaveLength(1);
    expect(calls[0].sub).toEqual(["ideas", "add"]);
    expect(calls.flatMap((call) => call.sub)).not.toContain("status");
    expect(outcome.hud).toContain("Command-Line Access");
  });
});
