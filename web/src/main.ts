import type { Report } from "./core/check";
import { fifty } from "./lib/fifty";
import { $, html } from "./ui/dom";
import { pct, renderGraph, type GraphView } from "./ui/graph";
import { focusIn, gsap, intro, lenis, reduced, reveals, riseLines, scrollToEl, ScrollTrigger, startMotion } from "./ui/motion";
import {
  candidates, evidenceBlock, fiftyLine, initLines, LEGEND, liveBlock, settleBlock, targetHead, updateVerdicts,
  verdictBlocks, VERDICT_WORD, whatIfOutcome,
} from "./ui/report";
import { mountShell } from "./ui/shell";
import stats from "./content/stats.json";

startMotion();
mountShell("check");

const EXAMPLES = [
  { q: "Almaz Antey Telecommunications", real: true, shows: "On no list itself, but 51% owned by a sanctioned Russian defence group in 2014–15, as OFAC stated when it fined a US exporter in 2018." },
  { q: "Harbor Light Trading", real: false, shows: "Two listed owners: 30% directly and 25% through a holding company. Neither reaches 50% alone; together they hold 55%." },
  { q: "Polyus Finance", real: true, shows: "The UK register gives its owner's share only as a 25–50% band. That can't decide a 50% rule, so Fifty says what would." },
  { q: "Rosneft Deutschland GmbH", real: true, shows: "GLEIF says Rosneft consolidates it in its accounts. Consolidation shows control, not ownership, so the share stays open." },
  { q: "Ostra Precision", real: false, shows: "Owned through a chain by an Entity List company: a matter for the BIS Affiliates Rule, which is suspended until 2027." },
];

// ---------- hero ----------
const home = $("#home");
const h1 = $("#hero-title");
intro(() => {
  riseLines(h1, 0.1);
  if (!reduced) gsap.fromTo(".hero-top, .hero-lede, .search, .try, .search-note, .specimen", { opacity: 0, y: 16 },
    { opacity: 1, y: 0, duration: 1.1, ease: "expo.out", stagger: 0.07, delay: 0.45 });
  if (!reduced) gsap.delayedCall(3.2, roll);
});

const WORDS = ["supplier", "customer", "shipper", "bank", "buyer", "lender"];
// The word rolls like a cube: the face leaves upward while the next rises from below, and the width eases between the
// two words so the question mark glides instead of jumping. The loop runs on GSAP's ticker, which stops in a hidden
// tab, so swaps can never pile up; it also rests while the result view is open.
const roller = $(".roller");
let wordIndex = 0;
if (reduced) $(".w.cycle-w").classList.add("risen");
function roll() {
  if (home.hidden) return void gsap.delayedCall(1, roll);
  const faces = [...roller.querySelectorAll<HTMLElement>(".face")];
  faces.slice(1).forEach((f) => f.remove());
  const cur = faces[0];
  gsap.set(cur, { clearProps: "transform,opacity" });
  wordIndex = (wordIndex + 1) % WORDS.length;
  const next = document.createElement("span");
  next.className = "face next";
  next.textContent = WORDS[wordIndex];
  roller.appendChild(next);
  const origin = `50% 50% ${-cur.offsetHeight / 2}px`;
  gsap.set(roller, { width: cur.offsetWidth });
  gsap.timeline({
    defaults: { duration: 1.05, ease: "power4.inOut" },
    onComplete: () => {
      cur.remove();
      next.classList.remove("next");
      gsap.set(roller, { clearProps: "width" });
      gsap.set(next, { clearProps: "transform,opacity" });
      gsap.delayedCall(2.4, roll);
    },
  })
    .to(roller, { width: next.offsetWidth }, 0)
    .fromTo(cur, { rotationX: 0, opacity: 1, transformOrigin: origin }, { rotationX: 90, opacity: 0 }, 0)
    .fromTo(next, { rotationX: -90, opacity: 0, transformOrigin: origin }, { rotationX: 0, opacity: 1 }, 0);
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
    <div class="card-foot"><span class="index">${i + 1}/${EXAMPLES.length}</span><span class="tag${e.real ? "" : " fictional"}">${e.real ? "Real company" : "Fictional"}</span></div>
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
    requestAnimationFrame(() => ScrollTrigger.refresh());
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

// ---------- examples: on narrower screens the section pins and the cards travel sideways as you scroll ----------
{
  const section = $("#examples");
  const view = $(".cards-viewport", section);
  const track = $("#cards");
  if (reduced) section.classList.add("no-pin");
  else {
    const mm = gsap.matchMedia();
    mm.add("(max-width: 1180px)", () => {
      const distance = () => Math.max(0, track.scrollWidth - view.clientWidth);
      const navH = () => $("#nav")?.offsetHeight ?? 64;
      gsap.to(track, {
        x: () => -distance(),
        ease: "none",
        scrollTrigger: {
          trigger: section,
          start: () => (section.offsetHeight + navH() < innerHeight ? `center ${(innerHeight + navH()) / 2}` : `top ${navH()}`),
          end: () => `+=${distance()}`,
          pin: true,
          scrub: 0.8,
          invalidateOnRefresh: true,
          // come to rest with a card centred
          snap: {
            snapTo: (v: number) => {
              const d = distance();
              const stops = [...track.children].map((c) => {
                const el = c as HTMLElement;
                return Math.min(1, Math.max(0, (el.offsetLeft - (view.clientWidth - el.offsetWidth) / 2) / d));
              });
              return stops.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
            },
            duration: { min: 0.25, max: 0.6 },
            delay: 0.08,
            ease: "power2.inOut",
          },
        },
      });
    });
  }
}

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

// ---------- checks: a result opens in its own view, with its own URL (?q=), on the same tab ----------
// A separate page would reload Relate and the lists (a few seconds); a view keeps the loaded store and still behaves
// like a page: its own address, the back button, and a scroll that starts at the top.
const view = $("#results");
const results = $("#result");
const form = $<HTMLFormElement>("#search");
const input = $<HTMLInputElement>("#q");
const form2 = $<HTMLFormElement>("#search2");
const input2 = $<HTMLInputElement>("#q2");
let graph: GraphView | null = null;
let current: { base: Report; query: string } | null = null;
let seq = 0;

for (const [f, i] of [[form, input], [form2, input2]] as const)
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = i.value.trim();
    if (q) run(q);
    i.blur();
  });

function toTop() {
  const l = lenis();
  if (l) l.scrollTo(0, { immediate: true, force: true });
  else window.scrollTo(0, 0);
}

/** Switches between the home page and the result view, like a page change. */
function show(which: "home" | "result", then?: () => void) {
  const from = which === "home" ? view : home;
  const to = which === "home" ? home : view;
  if (from.hidden && !to.hidden) return then?.();
  const swap = () => {
    from.hidden = true;
    to.hidden = false;
    toTop();
    ScrollTrigger.refresh();
    then?.();
    if (!reduced) gsap.fromTo(to, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.6, ease: "expo.out", clearProps: "transform,opacity" });
  };
  if (reduced || from.hidden) return swap();
  gsap.to(from, { opacity: 0, y: -10, duration: 0.28, ease: "power2.in", onComplete: () => {
    gsap.set(from, { clearProps: "opacity,transform" });
    swap();
  } });
}

function goHome(push = true, hash = "") {
  seq++;
  if (push) history.pushState({}, "", `${location.pathname}${hash}`);
  show("home", () => {
    if (hash) {
      const el = document.querySelector<HTMLElement>(hash);
      if (el) requestAnimationFrame(() => scrollToEl(el));
    }
  });
}

// Links back to this page (the brand, "Check", "Examples") leave the result view without reloading Relate.
document.addEventListener("click", (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname !== location.pathname || url.search || view.hidden) return;
  e.preventDefault();
  e.stopPropagation();
  goHome(true, url.hash);
}, true);

async function run(query: string, push = true) {
  const my = ++seq;
  input2.value = query;
  if (push) history.pushState({ q: query }, "", `${location.pathname}?q=${encodeURIComponent(query)}`);
  document.title = `${query} · Fifty`;
  const wait = (text: string) => html`<div class="result-head result-wait"><div><span class="label">Result for “${query}”</span>
      <h2 class="headline" id="result-title">Checking…</h2>
      <p class="label result-note" id="result-note">${text}</p>
      <span class="sk-line" style="width:min(520px,80%)"></span><span class="sk-line" style="width:min(380px,60%)"></span></div></div>`.html;
  results.innerHTML = wait(fifty().state.stage === "ready" ? "Searching the loaded data…" : "Loading the lists into Relate first…");
  show("result");
  try {
    const { report, ms } = await fifty().check(query, undefined, (text) => {
      if (my === seq) $("#result-note", results)?.replaceChildren(text);
    });
    if (my !== seq) return;
    render(report, ms);
  } catch (err) {
    if (my !== seq) return;
    results.innerHTML = html`<div class="result-head"><div><span class="label">Result for “${query}”</span>
      <h2 class="headline" id="result-title">Something went wrong</h2><p class="notice">${(err as Error).message}</p></div></div>`.html;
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
  let n = report.live?.fetched ? 1 : 0; // the live block, when there is one, is (01)
  const no = () => `(${String(++n).padStart(2, "0")})`;
  results.innerHTML = html`
    ${targetHead(report, ms)}
    ${verdictBlocks(report)}
    ${liveBlock(report)}
    <div class="block"><header><span class="label">${no()} Who owns it</span><h3 class="headline">The ownership chain</h3>
      <p>Listed parties at the top, ${report.target.name} at the bottom. Each link carries its share and the record it comes from.</p></header>
      <div id="graph-host">${report.edges.length ? "" : html`<p class="notice">${report.target.kind === "listing"
        ? "This is a listed party itself. Fifty has no ownership records for it; its own listing is the answer."
        : "Fifty has no ownership records for this company. Without them it can't be cleared."}</p>`}</div></div>
    ${direct.length ? html`<div class="block" id="whatif"><header><span class="label">${no()} What if</span><h3 class="headline">Test a different share</h3>
      <p>Records often give a share as a range, such as 25–50%. If you learn the real figure, from the company or a filing, set it here and see if the answer changes. Nothing is saved.</p></header>
      <div><p class="whatif-q" id="whatif-q">Move a stake to ask “what if”.</p>
        ${direct.map((e) => html`<div class="stake" data-owner="${e.owner}" data-lo="${e.min_pct}" data-hi="${e.max_pct}">
          <div class="stake-name">${report.entities[e.owner]?.name ?? e.owner}<span class="label stake-rec">Records say ${pct(e.min_pct, e.max_pct)}</span></div>
          <div class="range"><div class="range-fill"></div><div class="range-band"></div><div class="range-fifty"></div>
            <input type="range" min="0" max="100" step="1" value="${e.min_pct}" aria-label="${`Lowest share held by ${report.entities[e.owner]?.name ?? e.owner}`}" data-end="lo" />
            <input type="range" min="0" max="100" step="1" value="${e.max_pct}" aria-label="${`Highest share held by ${report.entities[e.owner]?.name ?? e.owner}`}" data-end="hi" /></div>
          <div class="stake-val"></div></div>`)}
        <div class="whatif-out" id="whatif-out" aria-live="polite">${whatIfOutcome(report, report)}</div>
        <div class="whatif-actions"><button class="pill light" type="button" id="whatif-reset">Back to the records</button></div></div></div>` : ""}
    <div class="block"><header><span class="label">${no()} What would settle it</span><h3 class="headline">Facts that decide it</h3>
      <p>If the verdict is “Can't clear” or “Name on a list”, these are the facts that would turn it into a firm answer.</p></header>
      <div id="settle">${settleBlock(report)}</div></div>
    <div class="block"><header><span class="label">${no()} Evidence</span><h3 class="headline">Every record behind it</h3>
      <p>${report.disclaimer}</p></header><div id="evidence">${evidenceBlock(report)}</div></div>
    <p style="padding-bottom:24px"><button class="pill light" type="button" id="again">Check another company</button></p>`.html;
  $("#again", results).addEventListener("click", () => {
    scrollToEl(document.body);
    setTimeout(() => input2.focus({ preventScroll: true }), 700);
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
  // The report these sliders belong to. A new search replaces `current`, and a what-if
  // answer that comes back after that must not land on the new company's page.
  const view = current;
  // Bumped by "Back to the records", so an answer already on its way is dropped.
  let gen = 0;
  const live = (g: number) => current === view && g === gen;
  // A drag fires many input events. Run one check at a time and keep only the latest
  // position. Answers come back in order, so each one is newer than the one on screen.
  let running = false;
  let queued: (() => Promise<void>) | null = null;
  const run = async (job: () => Promise<void>) => {
    if (running) {
      queued = job;
      return;
    }
    running = true;
    try {
      await job();
    } finally {
      running = false;
      const next = queued;
      queued = null;
      if (next) void run(next);
    }
  };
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
    gen++;
    queued = null;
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
    $("#whatif-out", box).innerHTML = whatIfOutcome(rep, base).html;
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
      const g = gen;
      void run(async () => {
        if (!live(g)) return;
        try {
          const { report } = await fifty().check(view!.query, { owner: s.dataset.owner!, lo, hi });
          if (!live(g)) return;
          q.textContent = `What if ${base.entities[s.dataset.owner!]?.name ?? s.dataset.owner} held ${pct(lo, hi)} of ${base.target!.name}?`;
          apply(report);
        } catch (err) {
          if (live(g)) q.textContent = (err as Error).message;
        }
      });
    }));
  });
  $("#whatif-reset", box).addEventListener("click", reset);
}

// ---------- URL state ----------
window.addEventListener("popstate", () => {
  const q = new URLSearchParams(location.search).get("q");
  if (q) run(q, false);
  else {
    document.title = "Fifty: who really owns your supplier?";
    goHome(false, location.hash);
  }
});
const initial = new URLSearchParams(location.search).get("q");
if (initial) run(initial, false);

reveals();
