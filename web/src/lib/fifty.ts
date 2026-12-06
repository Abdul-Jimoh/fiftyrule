// Page-side client for the Relate worker: one store per tab, requests matched to answers by id.
import type { Report, WhatIf } from "../core/check";
import type { FromWorker, ToWorker } from "./protocol";
import Worker from "../worker?worker";

export type LoadState =
  | { stage: "engine" | "download" | "build"; fraction: number }
  | { stage: "ready"; ms: number }
  | { stage: "failed"; message: string };

class Fifty {
  private worker!: Worker;
  private seq = 0;
  private pending = new Map<number, {
    resolve: (r: { report: Report; ms: number }) => void;
    reject: (e: Error) => void;
    note?: (text: string) => void;
  }>();
  private listeners = new Set<(s: LoadState) => void>();
  state: LoadState = { stage: "engine", fraction: 0 };
  ready!: Promise<void>;
  private markReady!: () => void;

  constructor() {
    this.start();
  }

  private start() {
    this.ready = new Promise((r) => (this.markReady = r));
    this.worker = new Worker();
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.receive(ev.data);
    this.worker.onerror = (ev) => this.set({ stage: "failed", message: ev.message || "the worker stopped" });
    const msg: ToWorker = { type: "load", base: new URL("data/", document.baseURI).href };
    this.worker.postMessage(msg);
  }

  private set(s: LoadState) {
    this.state = s;
    this.listeners.forEach((f) => f(s));
  }

  onState(f: (s: LoadState) => void) {
    this.listeners.add(f);
    f(this.state);
    return () => this.listeners.delete(f);
  }

  private receive(m: FromWorker) {
    if (m.type === "progress") {
      // Starting the engine, then the download (to 60%), then building the store (the rest).
      const f = Math.min(1, m.done / m.total);
      const fraction = m.stage === "engine" ? 0.04 : m.stage === "download" ? 0.05 + f * 0.55 : 0.6 + f * 0.4;
      this.set({ stage: m.stage, fraction });
    } else if (m.type === "ready") {
      this.set({ stage: "ready", ms: m.ms });
      this.markReady();
    } else if (m.type === "note") {
      this.pending.get(m.id)?.note?.(m.text);
    } else if (m.type === "report") {
      this.pending.get(m.id)?.resolve({ report: m.report, ms: m.ms });
      this.pending.delete(m.id);
    } else if (m.type === "error") {
      if (m.id !== undefined) {
        this.pending.get(m.id)?.reject(new Error(m.message));
        this.pending.delete(m.id);
      } else this.set({ stage: "failed", message: m.message });
      if (m.dead) this.restart();
    }
  }

  private restart() {
    this.worker.terminate();
    this.pending.forEach((p) => p.reject(new Error("the in-browser store stopped; reloading it")));
    this.pending.clear();
    this.start();
  }

  /** `note` hears progress on a slow check, such as a live GLEIF lookup. */
  async check(query: string, whatIf?: WhatIf, note?: (text: string) => void) {
    await this.ready;
    const id = ++this.seq;
    return new Promise<{ report: Report; ms: number }>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, note });
      const msg: ToWorker = { type: "check", id, query, whatIf };
      this.worker.postMessage(msg);
    });
  }
}

let instance: Fifty | null = null;
export const fifty = () => (instance ??= new Fifty());
