// E12.3: Ivy's envelope type is owned by lib/ivy.ts. This file must NOT compile.
import type { IvyEnvelope } from "../src/lib/ivy";

export const leaked: IvyEnvelope = { ok: true };
