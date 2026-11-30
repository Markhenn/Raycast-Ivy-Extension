import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const readProjectFile = (name: string) =>
  readFile(join(process.cwd(), name), "utf8");

// The Quick Add command's examples that are properties of the manifest, of `help.md` or of
// Raycast itself rather than of `capture`. None of these imports `src/quick-add.ts`:
// `@raycast/api` cannot load outside Raycast's host (D18 A).

describe("quick-add command and manifest", () => {
  it("E3.6: the default-interest preference is required with no default, so Raycast shows its setup form instead of running the command on first run", async () => {
    const manifest = JSON.parse(await readProjectFile("package.json"));
    const command = manifest.commands.find(
      (each: { name: string }) => each.name === "quick-add",
    );
    const preference = command.preferences.find(
      (each: { name: string }) => each.name === "defaultInterest",
    );

    expect(command.mode).toBe("no-view");
    expect(preference.required).toBe(true);
    // No default: nothing is hardcoded, so the first run is Raycast's setup form rather than a
    // capture, and the code has no unset branch to handle.
    expect(preference).not.toHaveProperty("default");
    // Command-level, not extension-level, so Today and Agenda are never blocked by it later.
    expect(manifest.preferences).toBeUndefined();
  });
  it("E6.4: help.md carries both the interest instruction and the Command-Line Access instruction, beside Raycast's own form", async () => {
    const help = await readProjectFile("help.md");

    // Raycast renders this beside its own setup form, so the design's "one screen naming the
    // switch and its location" is met by Raycast's form rather than by a command of ours.
    expect(help).toContain("Command-Line Access");
    expect(help).toContain("Ivy › Settings › General");
    expect(help).toMatch(/interest/i);
    expect(help).toContain("(none)");
  });
  it("E5.4: the command reports through showHUD, which closes Raycast's main window, so capture leaves no window behind", async () => {
    const command = await readProjectFile("src/quick-add.ts");

    // Raycast closes the main window when a HUD is shown, which is why this command reports
    // through showHUD and never through a toast or a view.
    expect(command).toContain("showHUD");
    expect(command).not.toContain("showToast");
  });
});
