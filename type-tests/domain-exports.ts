// E12.3, positive half: types.ts exports the domain types and the result union. This file must
// COMPILE; its sibling envelope-import.ts must not.
import type {
  Idea,
  Interest,
  IvyNote,
  IvyResult,
  SyncState,
  Task,
} from "../src/lib/types";

export const interest: Interest = { id: "i", title: "Inbox" };
export const idea: Idea = {
  id: "x",
  title: "t",
  state: "incomplete",
  supertask: false,
  interest,
};
export const task: Task = { ...idea, day: "2026-11-30" };
export const note: IvyNote = { code: "c", message: "m" };
export const sync: SyncState = "app";
export const result: IvyResult<{ added: Idea[] }> = {
  kind: "ok",
  data: { added: [idea] },
  notes: [note],
  sync,
};
