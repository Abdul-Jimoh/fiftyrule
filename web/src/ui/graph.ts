// The ownership graph: listed parties at the top, the company being checked at the bottom.
// Nodes are laid out in HTML rows (so they wrap on small screens); edges are drawn in SVG from their live positions.
import type { Listing, Report } from "../core/check";
import { html, raw } from "./dom";
import { gsap, reduced } from "./motion";

export const pct = (lo: number, hi: number) => (lo === hi ? `${fmt(lo)}%` : `${fmt(lo)}–${fmt(hi)}%`);
export const fmt = (x: number) => String(Number(x.toFixed(2)));

export function sourceName(source: string) {
  const s = source.split(":")[0].trim();
  if (s === "Companies House PSC") return "Companies House";
  if (s === "what-if") return "What-if";
  return s;
}

export function identifier(id: string, e?: Record<string, any>) {
  if (id.startsWith("lei:")) return `LEI ${id.slice(4)}`;
  if (id.startsWith("gb:")) return `UK company ${id.slice(3)}`;
  if (id.startsWith("psc-org:")) return "Owner named in a UK PSC record";
  if (e?.fictional) return "Fictional demo company";
  return e?.source ?? "";
}

export function listingsFor(report: Report): Record<string, Listing[]> {
  const out: Record<string, Listing[]> = {};
  for (const r of report.rules)
    for (const [eid, ls] of Object.entries(r.listings))
      for (const l of ls) if (!(out[eid] ??= []).some((x) => x.id === l.id)) out[eid].push(l);
  return out;
}

export function listingTags(ls: Listing[] = []) {
  return ls.map((l) => html`<span class="tag ${l.review ? "review" : "listed"}"
    title="${l.review ? "Matched by name and country: needs review" : `Matched by ${l.method === "lei" ? "LEI" : l.method === "uk-company-number" ? "company number" : "record"}`}">${l.list}${l.review ? " · name match" : ""}</span>`);
}

interface Placed {
  id: string;
  depth: number;
}

export interface GraphView {
  el: HTMLElement;
  redraw(): void;
  destroy(): void;
}

export function renderGraph(host: HTMLElement, report: Report, opts: { animate: boolean }): GraphView | null {
  const target = report.target!.id;
  const edges = report.edges;
  if (!edges.length) return null;
  const listings = listingsFor(report);
  const onPath = new Set<string>();
  for (const r of report.rules) for (const p of r.paths) for (let i = 0; i + 1 < p.length; i++) onPath.add(`${p[i]}>${p[i + 1]}`);

  // Depth = longest ownership distance above the target.
  const ids = new Set([target, ...edges.flatMap((e) => [e.owner, e.owned])]);
  const depth = new Map<string, number>([[target, 0]]);
  for (let pass = 0; pass < ids.size; pass++) {
    let changed = false;
    for (const e of edges) {
      const d = depth.get(e.owned);
      if (d === undefined) continue;
      if ((depth.get(e.owner) ?? -1) < d + 1 && d + 1 <= 12) {
        depth.set(e.owner, d + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const id of ids) if (!depth.has(id)) depth.set(id, 0); // a SAME_AS twin sits beside the target
  const maxD = Math.max(...depth.values());
  const layers: Placed[][] = Array.from({ length: maxD + 1 }, () => []);
  for (const [id, d] of depth) layers[d].push({ id, depth: d });
  // Order each layer by where its children sit (barycentre), working upward from the target.
  layers[0].sort((a, b) => Number(b.id === target) - Number(a.id === target));
  for (let d = 1; d <= maxD; d++) {
    const below = new Map<string, number>();
    for (let k = 0; k < d; k++) layers[k].forEach((n, i) => below.set(n.id, i / Math.max(1, layers[k].length - 1)));
    const score = (id: string) => {
      const xs = edges.filter((e) => e.owner === id && below.has(e.owned)).map((e) => below.get(e.owned)!);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0.5;
    };
    layers[d].sort((a, b) => score(a.id) - score(b.id));
  }

  const node = (id: string) => {
    const e = report.entities[id] ?? {};
    const ls = listings[id] ?? [];
    const firm = ls.some((l) => !l.review);
    const cls = id === target ? "target" : firm ? "listed" : ls.length ? "review" : "";
    const matched = ls.filter((l) => l.name && l.name !== e.name).map((l) => l.name);
    return html`<article class="node ${cls}" data-id="${id}">
      <div class="node-tags">${id === target ? html`<span class="tag">Checked</span>` : ""}${listingTags(ls)}${e.fictional ? html`<span class="tag fictional">Fictional</span>` : ""}</div>
      <div class="node-name">${e.name ?? id}</div>
      <div class="node-sub">${[identifier(id, e), e.jurisdiction && e.jurisdiction !== "XX" ? e.jurisdiction : ""].filter(Boolean).join(" · ")}</div>
      ${matched.length ? html`<div class="node-sub">Listed as: ${matched.join("; ")}</div>` : ""}
    </article>`;
  };

  host.innerHTML = html`<div class="graph" role="img" aria-label="${`Ownership graph: ${edges.length} links into ${report.target!.name}`}">
    <svg class="graph-edges" aria-hidden="true"><defs>
      <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="head" d="M0 0L10 5L0 10z"/></marker>
      <marker id="ahq" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8a8780"/></marker>
      <marker id="ahw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#9c6408"/></marker>
    </defs></svg>
    ${[...layers].reverse().map((l) => html`<div class="graph-layer${l.length > 1 ? " many" : ""}">${l.map((n) => node(n.id))}</div>`)}
  </div>`.html;

  const graph = host.querySelector<HTMLElement>(".graph")!;
  const svg = graph.querySelector("svg")!;
  const labels: HTMLElement[] = [];

  const draw = () => {
    svg.querySelectorAll("path.e").forEach((p) => p.remove());
    labels.forEach((l) => l.remove());
    labels.length = 0;
    // Measure in CSS pixels: under CSS zoom getBoundingClientRect is scaled, the SVG isn't.
    const raw = graph.getBoundingClientRect();
    const k = raw.width / graph.offsetWidth || 1;
    const css = (r: DOMRect) => ({ left: r.left / k, top: r.top / k, bottom: r.bottom / k, width: r.width / k, height: r.height / k });
    const box = css(raw);
    const rect = (id: string) => css(graph.querySelector(`.node[data-id="${CSS.escape(id)}"]`)!.getBoundingClientRect());
    // Spread the ends of several edges along a node's edge so they don't meet in one point.
    const outs = new Map<string, typeof edges>(), ins = new Map<string, typeof edges>();
    for (const e of edges) {
      (outs.get(e.owner) ?? outs.set(e.owner, []).get(e.owner)!).push(e);
      (ins.get(e.owned) ?? ins.set(e.owned, []).get(e.owned)!).push(e);
    }
    const cx = (id: string) => rect(id).left + rect(id).width / 2;
    const spread = (list: typeof edges, self: string, other: (e: (typeof edges)[0]) => string, e: (typeof edges)[0]) => {
      const sorted = [...list].sort((a, b) => cx(other(a)) - cx(other(b)));
      const r = rect(self);
      const i = sorted.indexOf(e), n = sorted.length;
      const w = Math.min(r.width * 0.6, 26 * (n - 1));
      return r.left + r.width / 2 - w / 2 + (n > 1 ? (w * i) / (n - 1) : 0);
    };
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    for (const e of edges) {
      const a = rect(e.owner), b = rect(e.owned);
      const x1 = spread(outs.get(e.owner)!, e.owner, (x) => x.owned, e) - box.left;
      const y1 = a.bottom - box.top;
      const x2 = spread(ins.get(e.owned)!, e.owned, (x) => x.owner, e) - box.left;
      const y2 = b.top - box.top - 2;
      const dy = Math.max(30, (y2 - y1) / 2);
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const whatif = e.source === "what-if";
      const quiet = !whatif && !onPath.has(`${e.owner}>${e.owned}`);
      const cls = ["e", whatif ? "whatif" : quiet ? "quiet" : "",
        e.min_pct === 0 && e.max_pct === 100 ? "open" : e.min_pct !== e.max_pct ? "band" : ""].filter(Boolean).join(" ");
      p.setAttribute("class", cls);
      p.setAttribute("d", `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`);
      p.setAttribute("marker-end", `url(#${whatif ? "ahw" : quiet ? "ahq" : "ah"})`);
      p.dataset.from = e.owner;
      svg.appendChild(p);
      const lab = document.createElement("div");
      lab.className = `edge-label${whatif ? " whatif" : ""}`;
      lab.textContent = `${pct(e.min_pct, e.max_pct)} · ${sourceName(e.source)}`;
      graph.appendChild(lab);
      const lw = lab.offsetWidth, lh = lab.offsetHeight;
      let x = (x1 + x2) / 2, y = (y1 + y2) / 2;
      x = Math.max(lw / 2, Math.min(box.width - lw / 2, x));
      for (let guard = 0; guard < 8; guard++) {
        const hit = placed.find((q) => Math.abs(q.x - x) < (q.w + lw) / 2 + 4 && Math.abs(q.y - y) < (q.h + lh) / 2 + 2);
        if (!hit) break;
        y = hit.y + (hit.h + lh) / 2 + 3;
      }
      placed.push({ x, y, w: lw, h: lh });
      lab.style.left = `${x}px`;
      lab.style.top = `${y}px`;
      lab.dataset.from = e.owner;
      labels.push(lab);
    }
  };

  draw();
  const ro = new ResizeObserver(() => draw());
  ro.observe(graph);

  if (opts.animate && !reduced) {
    const rows = [...graph.querySelectorAll<HTMLElement>(".graph-layer")];
    const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
    rows.forEach((row, i) => {
      const ids = [...row.querySelectorAll<HTMLElement>(".node")].map((n) => n.dataset.id!);
      tl.fromTo(row.querySelectorAll(".node"), { opacity: 0, y: -18, filter: "blur(6px)" },
        { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.8, stagger: 0.06, clearProps: "filter" }, i * 0.32);
      const out = [...svg.querySelectorAll<SVGPathElement>("path.e"), ...labels]
        .filter((p) => ids.includes((p as HTMLElement).dataset.from!));
      if (out.length) tl.fromTo(out, { opacity: 0 }, { opacity: 1, duration: 0.6, stagger: 0.04 }, i * 0.32 + 0.3);
    });
  }

  return { el: graph, redraw: draw, destroy: () => ro.disconnect() };
}

export const LEGEND = raw(`<div class="legend label">
  <span><span class="marker" aria-hidden="true"></span>On a list (matched by LEI or company number)</span>
  <span><span class="marker hollow" aria-hidden="true"></span>Matched by name and country: needs review</span>
  <span><svg viewBox="0 0 30 8" aria-hidden="true"><path d="M0 4H30" stroke="#131312" stroke-width="1.5"/></svg>Exact share</span>
  <span><svg viewBox="0 0 30 8" aria-hidden="true"><path d="M0 4H30" stroke="#131312" stroke-width="1.5" stroke-dasharray="7 5"/></svg>Share known as a band</span>
  <span><svg viewBox="0 0 30 8" aria-hidden="true"><path d="M1 4H30" stroke="#131312" stroke-width="2" stroke-dasharray="1.5 5" stroke-linecap="round"/></svg>Consolidation only: 0–100%</span>
  <span><svg viewBox="0 0 30 8" aria-hidden="true"><path d="M0 4H30" stroke="#8a8780" stroke-width="1.5"/></svg>Doesn't lead to a listed party</span>
</div>`);
