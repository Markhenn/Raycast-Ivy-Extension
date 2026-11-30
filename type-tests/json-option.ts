// E2.2: no caller can supply --json, so it can never appear twice. This file must NOT compile.
import { run } from "../src/lib/ivy";

run({ sub: ["status"], options: { json: true } });
