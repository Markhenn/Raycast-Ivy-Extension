// E1.5: `--sync` is not a runtime strip, it is a missing key. This file must NOT compile.
import { run } from "../src/lib/ivy";

run({
  sub: ["ideas", "add"],
  positional: ["Buy milk"],
  options: { notes: "ok", sync: "off" },
});
