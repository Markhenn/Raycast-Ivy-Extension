import { getPreferenceValues, showHUD } from "@raycast/api";
import type { LaunchProps } from "@raycast/api";

import { run } from "./lib/ivy";
import type { Idea } from "./lib/types";
import { capture } from "./quick-add-logic";

/**
 * Glue, and nothing else (D18 A): read the preference, pass the real `run`, show what `capture`
 * returns. Every decision — validation, the retry, the HUD text — lives in `capture`, which is
 * pure and therefore testable outside Raycast's host. There is nothing here worth asserting,
 * which is the point of the seam.
 */

interface QuickAddArguments {
  title: string;
  notes?: string;
}

interface QuickAddPreferences {
  /** `required: true` with no default, so Raycast asks for it before this ever runs (E3.6). */
  defaultInterest: string;
}

export default async function QuickAdd(
  props: LaunchProps<{ arguments: QuickAddArguments }>,
): Promise<void> {
  const { defaultInterest } = getPreferenceValues<QuickAddPreferences>();

  const outcome = await capture(
    {
      title: props.arguments.title,
      notes: props.arguments.notes,
      interest: defaultInterest,
    },
    (call) => run<{ added: Idea[] }>(call),
  );

  // A HUD is one line — `showHUD` takes a single string — so Ivy's note follows the composed
  // line rather than sitting under it. Showing a HUD also closes Raycast's main window, so a
  // capture leaves no window behind (E5.4).
  await showHUD(
    outcome.note ? `${outcome.hud} — ${outcome.note}` : outcome.hud,
  );
}
