const raycast = require("@raycast/eslint-config");

// What only one Agenda file may do is held here rather than in a test: a test's name must start with an example ID, and
// these are not examples (docs/plans/step-4-agenda.md, "Tests").
const noProcess = ["child_process", "node:child_process"].map((name) => ({
  name,
  message: "Only src/lib/ivy.ts starts Ivy. Use the `run` that is passed in.",
}));
const noRaycast = {
  name: "@raycast/api",
  message: "Only src/agenda.tsx may use it: it cannot load in a test.",
};
const refuse = (...paths) => ({
  "no-restricted-imports": ["error", { paths }],
});

module.exports = [
  ...raycast,
  {
    files: ["src/agenda*"],
    rules: { "no-console": "error", ...refuse(...noProcess, noRaycast) },
  },
  { files: ["src/agenda.tsx"], rules: refuse(...noProcess) },
  // The live write test sends options the extension never sends, so it may call Ivy itself. It also prints what it found.
  {
    files: ["src/agenda*.live.test.ts"],
    rules: { "no-console": "off", ...refuse(noRaycast) },
  },
];
