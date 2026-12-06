import type { Report, WhatIf } from "../core/check";

export type ToWorker =
  | { type: "load"; base: string }
  | { type: "check"; id: number; query: string; whatIf?: WhatIf };

export type FromWorker =
  | { type: "progress"; stage: "engine" | "download" | "build"; done: number; total: number }
  | { type: "ready"; ms: number }
  | { type: "report"; id: number; report: Report; ms: number }
  | { type: "note"; id: number; text: string }
  | { type: "error"; id?: number; message: string; dead: boolean };
