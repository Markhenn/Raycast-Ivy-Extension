import type { IvyCall, IvyOptions } from "./lib/ivy";
import type { Idea, IvyResult } from "./lib/types";

/**
 * The adapter's `run`, narrowed to the one call this command makes. Injected rather than
 * imported, which is what keeps `capture` pure and testable outside Raycast's host (D18 A).
 */
export type CaptureRun = (
  call: IvyCall,
) => Promise<IvyResult<{ added: Idea[] }>>;

/** Ivy's own wording, so blocking locally says exactly what Ivy would have said (R1, E1.3). */
const NO_TITLE = "A task needs a title.";

/**
 * The preference value that means "file this nowhere". A literal rather than an empty field,
 * because the preference is `required: true` and so can never be empty (R3, E3.2).
 */
const NO_INTEREST = "(none)";

/**
 * The two ways Ivy can reject the interest rather than the capture. Keyed on `error.code`, never
 * on the exit number: `interest-not-found` is 4 and `ambiguous-interest` is 5 (R3, E3.3, E3.4).
 */
const INTEREST_REJECTED = ["interest-not-found", "ambiguous-interest"];

/**
 * Roughly a HUD's width. The title is the only part cut, because it is the only part the user
 * can reconstruct from memory — the destination and the warnings cannot be (R5, D23 A).
 */
const HUD_TITLE_LIMIT = 120;

function fitTitle(title: string): string {
  // By code point, not code unit: slicing a string mid-surrogate turns an emoji into a
  // replacement glyph in the one part of the HUD the user is reading for their own words.
  const characters = Array.from(title);
  if (characters.length <= HUD_TITLE_LIMIT) return title;
  return `${characters.slice(0, HUD_TITLE_LIMIT - 1).join("")}…`;
}

/**
 * One fixed order, and the whole of D23 A: destination, then any filing warning, then the sync
 * state, then the title. The status parts come first because all three can be true of one
 * capture and none of them can be reconstructed from memory; the title can, so it is the only
 * part that is ever cut.
 */
function composeHud(
  destination: string,
  warnings: string[],
  title: string,
): string {
  const status = warnings.length > 0 ? ` (${warnings.join(", ")})` : "";
  return `Added to ${destination}${status}: ${fitTitle(title)}`;
}

/** What this capture asks Ivy for. No sync flag appears, and none can: IvyOptions has no key. */
function ideasAddOptions(input: CaptureInput): IvyOptions {
  const options: IvyOptions = {};
  if (input.interest !== NO_INTEREST) options.interest = input.interest;
  // Trim to decide, not to edit: indentation and line breaks can be part of what was captured.
  if (input.notes?.trim()) options.notes = input.notes;
  return options;
}

export interface CaptureOutcome {
  /** One composed line, in a fixed order: destination, filing warning, sync state, title. */
  hud: string;
  /**
   * Ivy's own note, when it sent one, kept out of `hud` so each surface places it for itself
   * (R7). A Raycast HUD is a single line, so `src/quick-add.ts` appends it to the line; a view
   * in a later step can put it underneath.
   */
  note?: string;
}

export interface CaptureInput {
  title: string;
  notes?: string;
  /** The default-interest preference: an interest title, or the sentinel "(none)". */
  interest: string;
}

export async function capture(
  input: CaptureInput,
  run: CaptureRun,
): Promise<CaptureOutcome> {
  const title = input.title.trim();
  if (title === "") return { hud: NO_TITLE };

  const options = ideasAddOptions(input);
  const add = (withOptions: IvyOptions) =>
    run({
      sub: ["ideas", "add"],
      positional: [title],
      options: withOptions,
      class: "write",
      produces: "added",
    });

  const warnings: string[] = [];
  let result = await add(options);
  if (
    result.kind === "error" &&
    INTEREST_REJECTED.includes(result.code) &&
    options.interest !== undefined
  ) {
    // Nothing was created (adapter E14.4), so a second call loses no capture. The retry is
    // exactly the capture the user would have got from a "(none)" preference (E3.3).
    warnings.push(`interest "${input.interest}" not found`);
    result = await add(ideasAddOptions({ ...input, interest: NO_INTEREST }));
  }
  if (result.kind !== "ok") {
    // Every other outcome already carries a sentence a human can act on: the adapter owns
    // Ivy's words and our own, and this command adds nothing to them (R6, R14).
    const detail = result.kind === "unconfirmed" ? ` ${result.detail}` : "";
    return { hud: `${result.title}${detail}` };
  }

  // Ivy files an idea with no interest at the top of Ideas, which is what the user will see.
  const destination = result.data.added[0].interest?.title ?? "Ideas";
  // A success that has not left this Mac says so: `pending` is the one sync value the user can
  // act on, and it is the case R7's notes exist to surface (R5, E5.5, D12 A).
  if (result.sync === "pending") warnings.push("this Mac only");

  return {
    hud: composeHud(destination, warnings, title),
    note: result.notes[0]?.message,
  };
}
