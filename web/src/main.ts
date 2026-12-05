import "./styles.css";
import type { Report } from "./core/check";
import { fifty } from "./lib/fifty";
import { $, html } from "./ui/dom";
import { renderGraph, type GraphView } from "./ui/graph";
import { focusIn, gsap, reduced, reveals, riseLines, scrollToEl, ScrollTrigger, startMotion } from "./ui/motion";
import {
  candidates, evidenceBlock, fiftyLine, initLines, LEGEND, settleBlock, targetHead, updateVerdicts,
  verdictBlocks, VERDICT_WORD,
} from "./ui/report";
import { mountShell } from "./ui/shell";
import stats from "./content/stats.json";

startMotion();
mountShell("check");

const EXAMPLES = [
  { q: "Harbor Light Trading", real: false, shows: "Two listed owners: 30% directly and 25% through a holding company. Neither reaches 50% alone; together they hold 55%." },
  { q: "Persia International Bank", real: true, shows: "A London bank on the SDN list itself, and owned by two Iranian banks that Companies House names as its shareholders." },
  { q: "Polyus Finance", real: true, shows: "The UK register gives its owner's share only as a 25–50% band. That can't decide a 50% rule, so Fifty says what would." },
  { q: "Rosneft Deutschland GmbH", real: true, shows: "GLEIF says Rosneft consolidates it in its accounts. Consolidation shows control, not ownership, so the share stays open." },
  { q: "Ostra Precision", real: false, shows: "Owned through a chain by an Entity List company: a matter for the BIS Affiliates Rule, which is suspended until 2027." },
];

// ---------- hero ----------
const h1 = $("#hero-title");
riseLines(h1, 0.15);
gsap.from(".hero-top, .search, .try, .specimen", { opacity: 0, y: reduced ? 0 : 16, duration: 1.1, ease: "expo.out", stagger: 0.08, delay: 0.55 });

const WORDS = ["supplier", "customer", "shipper", "bank", "buyer", "lender"];
const word = $(".cycle-word");
if (!reduced) {
  let i = 0;
  const swap = () => {
    i = (i + 1) % WORDS.length;
    gsap.timeline()
      .to(word, { opacity: 0, filter: "blur(16px)", yPercent: -12, duration: 0.3, ease: "power2.in" })
      .add(() => { word.textContent = WORDS[i]; })
      .fromTo(word, { opacity: 0, filter: "blur(16px)", yPercent: 12 }, { opacity: 1, filter: "blur(0px)", yPercent: 0, duration: 0.6, ease: "expo.out" });
  };
  setInterval(() => document.visibilityState === "visible" && swap(), 2800);
}

// ---------- store status ----------
const status = $("#status");
const statusText = $(".status-text", status);
const statusBar = $(".status-bar i", status);
fifty().onState((s) => {
  status.classList.toggle("ready", s.stage === "ready");
  if (s.stage === "ready") {
    statusText.textContent = `Ready · ${stats.listings.toLocaleString("en")} listed parties and ${stats.entities} companies loaded into Relate in ${(s.ms / 1000).toFixed(1)} s`;
    fillCards();
    fillSpecimen();
  } else if (s.stage === "failed") statusText.textContent = `The in-browser store didn't load: ${s.message}. Reload to try again.`;
  else {
    statusBar.style.transform = `scaleX(${s.fraction})`;
    statusText.textContent = s.stage === "engine"
      ? "Starting Relate in your browser…"
      : s.stage === "download"
        ? `Downloading the lists · ${Math.round(s.fraction * 100)}%`
        : `Building the graph in Relate · ${Math.round(s.fraction * 100)}%`;
  }
});

// ---------- try chips and example cards ----------
$("#try").innerHTML = html`<span class="label">Try</span>${EXAMPLES.map((e) =>
  html`<button class="chip" type="button" data-q="${e.q}">${e.q}${e.real ? "" : " (fictional)"}</button>`)}`.html;

$("#cards").innerHTML = EXAMPLES.map((e, i) => html`
  <a class="card" href="${`./?q=${encodeURIComponent(e.q)}`}" data-q="${e.q}" data-reveal="${i * 0.06}">
    <div class="card-foot"><span class="index">(${i + 1}–${EXAMPLES.length})</span><span class="tag${e.real ? "" : " fictional"}">${e.real ? "Real company" : "Fictional"}</span></div>
    <h3>${e.q}</h3>
    <p>${e.shows}</p>
    <div class="spacer"></div>
    <div class="card-live">${fiftyLine(0, 0, "clear")}</div>
    <div class="card-foot"><span class="link">Run this check</span><span class="card-verdict label">Loading…</span></div>
  </a>`.html).join("");

async function fillSpecimen() {
  try {
    const { report } = await fifty().check("Harbor Light Trading");
    const r = report.rules.find((x) => x.rule === "OFAC")!;
    const host = $("#sp-graph");
    renderGraph(host, report, { animate: true });
    const v = $("#sp-verdict");
    v.textContent = VERDICT_WORD[r.verdict];
    v.dataset.verdict = r.verdict;
    focusIn(v, 0.9);
    $("#sp-read").textContent = `${r.lo}%`;
    $("#sp-line").innerHTML = fiftyLine(r.lo, r.hi, r.verdict).html;
    initLines($("#sp-line"), true);
  } catch {
    $("#specimen").hidden = true;
  }
}

let cardsFilled = false;
async function fillCards() {
  if (cardsFilled) return;
  cardsFilled = true;
  for (const card of document.querySelectorAll<HTMLElement>(".card")) {
    try {
      const { report } = await fifty().check(card.dataset.q!);
      const r = report.rules.find((x) => x.verdict === report.verdict) ?? report.rules[0];
      if (!r) continue;
      const line = card.querySelector<HTMLElement>(".fl")!;
      line.dataset.lo = String(r.lo);
      line.dataset.hi = String(r.hi);
      line.dataset.verdict = r.verdict;
      card.querySelector(".card-verdict")!.textContent = `${r.rule} · ${VERDICT_WORD[r.verdict]}`;
      ScrollTrigger.create({ trigger: card, start: "top 92%", once: true, onEnter: () => initLines(card, true) });
    } catch {
      card.querySelector(".card-verdict")!.textContent = "";
    }
  }
}

document.addEventListener("click", (e) => {
  const t = (e.target as Element).closest<HTMLElement>("[data-q]");
  if (!t || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  run(t.dataset.q!);
});

// ---------- the aggregation demo, driven by scroll ----------
{
  const line = $("#demo-line");
  const a = $(".seg.a", line), b = $(".seg.b", line);
  const out = { a: $("#demo-a"), b: $("#demo-b"), t: $("#demo-t"), v: $("#demo-v") };
  const paint = (p: number) => {
    const av = Math.min(30, p * 60), bv = Math.max(0, Math.min(25, (p - 0.5) * 50));
    a.style.width = `${av}%`;
    b.style.left = `${av}%`;
    b.style.width = `${bv}%`;
    const total = Math.round(av + bv);
    out.a.textContent = `${Math.round(av)}%`;
    out.b.textContent = `${Math.round(bv)}%`;
    out.t.textContent = `${total}%`;
    const over = total >= 50;
    line.classList.toggle("over", over);
    out.v.textContent = over ? "At or over the line: restricted, though neither owner is over 50% alone." : "Below the line: not restricted by ownership.";
  };
  if (reduced) paint(1);
  else {
    paint(0);
    ScrollTrigger.create({ trigger: line, start: "top 85%", end: "top 30%", scrub: 0.6, onUpdate: (st) => paint(st.progress) });
  }
}

// ---------- checks ----------
const results = $("#results");
const form = $<HTMLFormElement>("#search");
const input = $<HTMLInputElement>("#q");
let graph: GraphView | null = null;
let current: { base: Report; query: string } | null = null;
let seq = 0;

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const q = input.value.trim();
  if (q) run(q);
});

async function run(query: string, push = true) {
  const my = ++seq;
  input.value = query;
  if (push) history.pushState({ q: query }, "", `?q=${encodeURIComponent(query)}`);
  results.hidden = false;
  if (fifty().state.stage !== "ready") {
    results.innerHTML = html`<div class="result-head"><div><span class="label">Result for “${query}”</span>
      <h2 class="headline">Loading the lists first…</h2></div></div>`.html;
  }
  scrollToEl(results);
  try {
    const { report, ms } = await fifty().check(query);
    if (my !== seq) return;
    render(report, ms);
  } catch (err) {
    if (my !== seq) return;
    results.innerHTML = html`<div class="result-head"><div><span class="label">Result for “${query}”</span>
      <h2 class="headline">Something went wrong</h2><p class="notice">${(err as Error).message}</p></div></div>`.html;
  }
}

function render(report: Report, ms: number) {
  graph?.destroy();
  graph = null;
  current = null;
  if (!report.target) {
    results.innerHTML = candidates(report).html;
    reveals(results);
    return;
  }
  current = { base: report, query: report.query };
  const direct = report.edges.filter((e) => e.owned === report.target!.id);
  results.innerHTML = html`
    ${targetHead(report, ms)}
    ${verdictBlocks(report)}
    <div class="block"><header><span class="label">(02) Who owns it</span><h3 class="headline">The ownership chain</h3>
      <p>Listed parties at the top, ${report.target.name} at the bottom. Each link carries its share and the record it comes from.</p></header>
      <div id="graph-host">${report.edges.length ? "" : html`<p class="notice">${report.target.kind === "listing"
        ? "This is a listed party itself. Fifty has no ownership records for it; its own listing is the answer."
        : "Fifty has no ownership records for this company. Without them it can't be cleared."}</p>`}</div></div>
    ${direct.length ? html`<div class="block" id="whatif"><header><span class="label">(03) What if</span><h3 class="headline">Try a different share</h3>
      <p>Drag a stake to see how the verdict would change. Nothing is saved; the records stay as they are.</p></header>
      <div><p class="whatif-q" id="whatif-q">Move a stake to ask “what if”.</p>
        ${direct.map((e) => html`<div class="stake" data-owner="${e.owner}" data-lo="${e.min_pct}" data-hi="${e.max_pct}">
          <div class="stake-name">${report.entities[e.owner]?.name ?? e.owner}</div>
          <div class="range"><div class="range-fill"></div><div class="range-band"></div><div class="range-fifty"></div>
            <input type="range" min="0" max="100" step="1" value="${e.min_pct}" aria-label="${`Lowest share held by ${report.entities[e.owner]?.name ?? e.owner}`}" data-end="lo" />
            <input type="range" min="0" max="100" step="1" value="${e.max_pct}" aria-label="${`Highest share held by ${report.entities[e.owner]?.name ?? e.owner}`}" data-end="hi" /></div>
          <div class="stake-val"></div></div>`)}
        <div class="whatif-actions"><button class="pill light" type="button" id="whatif-reset">Back to the records</button></div></div></div>` : ""}
    <div class="block"><header><span class="label">(${direct.length ? "04" : "03"}) What would settle it</span><h3 class="headline">Facts that decide it</h3>
      <p>If the verdict is “Can't clear”, these are the facts that would turn it into a firm answer.</p></header>
      <div id="settle">${settleBlock(report)}</div></div>
    <div class="block"><header><span class="label">(${direct.length ? "05" : "04"}) Evidence</span><h3 class="headline">Every record behind it</h3>
      <p>${report.disclaimer}</p></header><div id="evidence">${evidenceBlock(report)}</div></div>
    <p style="padding-bottom:24px"><button class="pill light" type="button" id="again">Check another company</button></p>`.html;
  $("#again", results).addEventListener("click", () => {
    scrollToEl(document.body);
    setTimeout(() => input.focus({ preventScroll: true }), 700);
  });

  results.querySelectorAll(".verdict-word").forEach((w, i) => focusIn(w as HTMLElement, 0.15 + i * 0.12));
  initLines(results, true);
  if (!reduced) gsap.from(results.querySelectorAll(".result-head > div > *"), { opacity: 0, y: 20, duration: 1, ease: "expo.out", stagger: 0.06 });
  const host = $("#graph-host", results);
  if (report.edges.length) {
    host.innerHTML = "";
    const go = () => {
      graph = renderGraph(host, report, { animate: true });
      host.insertAdjacentHTML("beforeend", LEGEND.html);
    };
    if (reduced) go();
    else ScrollTrigger.create({ trigger: host, start: "top 85%", once: true, onEnter: go });
  }
  wireWhatIf(report);
  ScrollTrigger.refresh();
}

function wireWhatIf(base: Report) {
  const box = document.getElementById("whatif");
  if (!box) return;
  const stakes = [...box.querySelectorAll<HTMLElement>(".stake")];
  const q = $("#whatif-q", box);
  let pending = 0;
  const paint = (s: HTMLElement) => {
    const [lo, hi] = [...s.querySelectorAll<HTMLInputElement>("input")].map((i) => Number(i.value));
    $(".range-fill", s).style.width = `${lo}%`;
    const band = $(".range-band", s);
    band.style.left = `${lo}%`;
    band.style.width = `${hi - lo}%`;
    $(".stake-val", s).textContent = lo === hi ? `${lo}%` : `${lo}–${hi}%`;
    return [lo, hi] as const;
  };
  const reset = () => {
    stakes.forEach((s) => {
      const [a, b] = s.querySelectorAll<HTMLInputElement>("input");
      a.value = s.dataset.lo!;
      b.value = s.dataset.hi!;
      paint(s);
    });
    q.textContent = "Move a stake to ask “what if”.";
    apply(base);
  };
  const apply = (rep: Report) => {
    updateVerdicts(results, rep);
    $("#settle", results).innerHTML = settleBlock(rep).html;
    if (graph) {
      graph.destroy();
      const host = $("#graph-host", results);
      graph = renderGraph(host, rep, { animate: false });
      host.insertAdjacentHTML("beforeend", LEGEND.html);
    }
  };
  stakes.forEach((s) => {
    paint(s);
    const inputs = [...s.querySelectorAll<HTMLInputElement>("input")];
    inputs.forEach((inp) => inp.addEventListener("input", async () => {
      const [a, b] = inputs;
      if (Number(a.value) > Number(b.value)) (inp === a ? b : a).value = inp.value;
      // One stake at a time: the others go back to their recorded values.
      stakes.filter((o) => o !== s).forEach((o) => {
        const [x, y] = o.querySelectorAll<HTMLInputElement>("input");
        x.value = o.dataset.lo!;
        y.value = o.dataset.hi!;
        paint(o);
      });
      const [lo, hi] = paint(s);
      const my = ++pending;
      try {
        const { report } = await fifty().check(current!.query, { owner: s.dataset.owner!, lo, hi });
        if (my !== pending) return;
        q.textContent = report.what_if;
        apply(report);
      } catch (err) {
        q.textContent = (err as Error).message;
      }
    }));
  });
  $("#whatif-reset", box).addEventListener("click", reset);
}

// ---------- URL state ----------
window.addEventListener("popstate", () => {
  const q = new URLSearchParams(location.search).get("q");
  if (q) run(q, false);
  else {
    results.hidden = true;
    results.innerHTML = "";
  }
});
const initial = new URLSearchParams(location.search).get("q");
if (initial) run(initial, false);

reveals();
