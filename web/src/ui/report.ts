// Renders a Report (the same JSON as `fifty check --json`) into the result sections.
import type { Candidate, Report, RuleResult } from "../core/check";
import { ARROW, html, raw, type Raw } from "./dom";
import { LEGEND, fmt, identifier, listingsFor, pct, sourceName } from "./graph";
import { gsap, reduced } from "./motion";

export const VERDICT_WORD: Record<string, string> = {
  restricted: "Restricted",
  name_match: "Name on a list",
  cant_clear: "Can't clear",
  clear: "No listed owner found",
};
export const RULE_TITLE = { OFAC: "OFAC 50 Percent Rule", BIS: "BIS Affiliates Rule" } as const;
export const RULE_STATUS = { OFAC: "In force", BIS: "Suspended through 10 Jan 2027" } as const;
/** What each rule covers, in plain words: same 50% test, different lists. */
export const RULE_WHAT = {
  OFAC: "US Treasury sanctions. Counts owners on the SDN list: no payments or dealings at all.",
  BIS: "US Commerce export controls. Counts owners on the Entity List, the MEU List and some SDN programmes: no exports of US goods or tech without a licence.",
} as const;

/** The fifty line: a 0–100 track, a fixed mark at 50, and the band of shares listed parties could hold. */
export function fiftyLine(lo: number, hi: number, verdict: string): Raw {
  return html`<div class="fl" data-verdict="${verdict}" data-lo="${lo}" data-hi="${hi}">
    <div class="fl-track"><div class="fl-solid"></div><div class="fl-band"></div><div class="fl-fifty"></div></div>
    <div class="fl-scale" aria-hidden="true"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div>
  </div>`;
}

/** Solid from 0 to the lowest share listed parties hold; hatched from there to the highest they could hold. */
export function setLine(el: HTMLElement, lo: number, hi: number, verdict: string, animate: boolean) {
  el.dataset.verdict = verdict;
  const solid = el.querySelector<HTMLElement>(".fl-solid")!;
  const band = el.querySelector<HTMLElement>(".fl-band")!;
  const s = { width: `${lo}%` }, b = { left: `${lo}%`, width: `${hi - lo}%` };
  if (!animate || reduced) {
    gsap.set(solid, s);
    gsap.set(band, b);
  } else {
    gsap.to(solid, { ...s, duration: 1.4, ease: "expo.out" });
    gsap.to(band, { ...b, duration: 1.4, ease: "expo.out" });
  }
}

export function initLines(root: ParentNode, animate: boolean, from0 = true) {
  root.querySelectorAll<HTMLElement>(".fl").forEach((el) => {
    if (from0 && animate && !reduced) {
      gsap.set(el.querySelector(".fl-solid"), { width: "0%" });
      gsap.set(el.querySelector(".fl-band"), { left: "0%", width: "0%" });
    }
    setLine(el, Number(el.dataset.lo), Number(el.dataset.hi), el.dataset.verdict!, animate);
  });
}

/** Ownership records that describe a past time ("2014-2015"), such as an enforcement notice. */
export const historical = (report: Report) => report.edges.filter((e) => e.period);

export function summary(r: RuleResult, name: string, live?: Report["live"], edges: Report["edges"] = []): string {
  if (r.listed) return `${name} is on the list itself.`;
  if (r.verdict === "name_match")
    return "The name you typed is on this rule's lists, but a name alone doesn't show it's the same company. Compare the country, address and registration number with the list entry before you deal with it.";
  if (r.note.startsWith("Fifty has no ownership records"))
    return live?.noParent
      ? `GLEIF reports no parent company: ${live.noParent.reason}. GLEIF doesn't record shareholders, so who owns it is still open, and no records is not a clearance.`
      : "Fifty has no ownership records for it, and no records is not a clearance.";
  const old = edges.find((e) => e.period);
  if (r.verdict === "restricted" && old)
    return `${old.source} states that listed parties owned ${fmt(r.lo)}% of it in ${old.period.replace("-", "–")}. That is a historical record: at 50% or more it counted as listed then. Check who owns it today.`;
  if (r.verdict === "restricted")
    return r.lo === r.hi
      ? `Listed parties own ${fmt(r.lo)}% of it. At 50% or more, it counts as listed.`
      : `Listed parties own at least ${fmt(r.lo)}% of it, even taking the lowest figure in every band.`;
  if (r.verdict === "cant_clear")
    return `Listed parties could own anywhere from ${fmt(r.lo)}% to ${fmt(r.hi)}% of it. The records can't say which side of 50% that falls.`;
  return r.paths.length
    ? `Listed parties own at most ${fmt(r.hi)}% of it, even taking the highest figure in every band. Fifty can't see owners the records don't publish.`
    : "None of its recorded owners leads to a listed party. Fifty can't see owners the records don't publish.";
}

function readout(r: RuleResult) {
  if (r.listed) return "On the list";
  if (r.verdict === "name_match") return "Same name";
  if (r.note.startsWith("Fifty has no ownership records")) return "No records";
  return pct(r.lo, r.hi);
}

/** Entity List record ids are 56-character hashes: show the start, keep the whole id in the tooltip. */
const shortId = (id: string) => (id.length > 16 ? `${id.slice(0, 10)}…` : id);

function listedAs(r: RuleResult, id: string): Raw {
  const own = r.listings[id] ?? Object.values(r.listings).flat();
  return html`<div class="listed-as">${own.map((l) => html`<div><strong>${l.list} · ${l.name}</strong>
    <div class="label">${[l.programs && `Programmes ${l.programs}`, l.record_id && `Record ${shortId(l.record_id)}`, l.review && "Matched by name and country: needs review"].filter(Boolean).join(" · ")}</div></div>`)}</div>`;
}

export function verdictBlocks(report: Report): Raw {
  const name = report.target!.name;
  const split = new Set(report.rules.map((r) => r.verdict)).size > 1;
  return html`<p class="verdicts-intro">${split
    ? "Two US rules apply the same test (do listed parties own 50% or more?) to different lists. The answers differ here because its owners are on one rule's lists and not the other's."
    : "Two US rules apply the same test (do listed parties own 50% or more?) to different lists, so Fifty answers each one."}</p>
  <div class="verdicts">${report.rules.map((r) => html`
    <section class="verdict" data-rule="${r.rule}" aria-label="${`${RULE_TITLE[r.rule]}: ${VERDICT_WORD[r.verdict]}`}">
      <div class="verdict-top"><span class="label">${RULE_TITLE[r.rule]}</span>
        <span class="tag${r.rule === "BIS" && !r.listed ? " warn" : ""}">${r.listed ? "In force" : RULE_STATUS[r.rule]}</span></div>
      <p class="verdict-what">${RULE_WHAT[r.rule]}</p>
      <h3 class="verdict-word display" data-verdict="${r.verdict}">${VERDICT_WORD[r.verdict]}</h3>
      <p class="verdict-sum">${summary(r, name, report.live, report.edges)}</p>
      <div><div class="readout">${readout(r)}</div>
        <span class="label">${r.listed ? "Listed under its own name" : r.verdict === "name_match" ? "Not confirmed as the same company" : "Share held by listed parties"}</span></div>
      ${r.listed || r.verdict === "name_match" ? listedAs(r, report.target!.id) : fiftyLine(r.lo, r.hi, r.verdict)}
      ${r.verdict === "name_match" && r.note.includes("legal form differs") ? html`<p class="verdict-note">${r.note.replace(/^Same name as: /, "Listed as ").replace(/\b[0-9a-f]{40,}\b/g, (h) => shortId(h))}.</p>` : ""}
      ${r.rule === "BIS" && r.note.includes("suspended") ? html`<p class="verdict-note">The Affiliates Rule is suspended until 10 January 2027. This result shows how the company would stand once it applies.</p>` : ""}
      ${r.listed && r.note && r.note !== "Listed itself." ? html`<p class="verdict-note">${r.note}</p>` : ""}
    </section>`)}</div>`;
}

export function updateVerdicts(root: HTMLElement, report: Report) {
  const name = report.target!.name;
  for (const r of report.rules) {
    const sec = root.querySelector<HTMLElement>(`.verdict[data-rule="${r.rule}"]`);
    if (!sec) continue;
    const word = sec.querySelector<HTMLElement>(".verdict-word")!;
    if (word.dataset.verdict !== r.verdict) {
      word.dataset.verdict = r.verdict;
      word.textContent = VERDICT_WORD[r.verdict];
      word.removeAttribute("aria-label"); // set by focusIn for the split letters; plain text needs none
      sec.setAttribute("aria-label", `${RULE_TITLE[r.rule]}: ${VERDICT_WORD[r.verdict]}`);
      if (!reduced) gsap.fromTo(word, { opacity: 0, filter: "blur(10px)" }, { opacity: 1, filter: "blur(0px)", duration: 0.5, clearProps: "filter" });
    }
    sec.querySelector(".verdict-sum")!.textContent = summary(r, name, report.live, report.edges);
    sec.querySelector(".readout")!.textContent = readout(r);
    const line = sec.querySelector<HTMLElement>(".fl");
    if (line) setLine(line, r.lo, r.hi, r.verdict, true);
  }
}

/** The verdicts under a what-if, next to the sliders, with what the records say when it differs. */
export function whatIfOutcome(rep: Report, base: Report): Raw {
  return html`${rep.rules.map((r) => {
    const was = base.rules.find((b) => b.rule === r.rule)!;
    const changed = was.verdict !== r.verdict;
    return html`<div class="wo-row${changed ? " changed" : ""}"><span class="label">${RULE_TITLE[r.rule]}</span>
      <span class="wo-verdict" data-verdict="${r.verdict}">${VERDICT_WORD[r.verdict]}</span>
      <span class="wo-was">${changed ? `Records say ${VERDICT_WORD[was.verdict]}` : "Same as the records"}</span></div>`;
  })}`;
}

export function settleBlock(report: Report): Raw {
  const facts = new Map<string, string[]>();
  for (const r of report.rules) for (const s of r.settle) (facts.get(s) ?? facts.set(s, []).get(s)!).push(r.rule);
  if (!facts.size) {
    const restricted = report.rules.some((r) => r.verdict === "restricted");
    return html`<p class="notice">${restricted
      ? "Nothing more is needed: even the lowest figures in the records put it at or over the line."
      : "Nothing in Fifty's records leads to a listed owner at or over the line. That isn't proof: Fifty knows only the owners its sources publish."}</p>`;
  }
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  return html`<ol class="settle">${[...facts].map(([f, rules]) => html`<li><div>${cap(f)}.<span class="settle-rule label">${rules.join(" · ")}</span></div></li>`)}</ol>`;
}

function recordLink(e: Report["edges"][0]) {
  if (e.source.startsWith("GLEIF")) {
    const child = e.record_id.split("|")[0];
    return html`<a href="${`https://search.gleif.org/#/record/${child}`}" rel="noopener">GLEIF record</a>`;
  }
  if (e.source.startsWith("Companies House") && e.record_id.startsWith("/company/"))
    return html`<a href="${`https://find-and-update.company-information.service.gov.uk${e.record_id}`}" rel="noopener">Companies House record</a>`;
  if (e.source === "what-if") return "Your what-if";
  if (e.record_id.startsWith("https://ofac.treasury.gov/"))
    return html`<a href="${e.record_id}" rel="noopener">OFAC enforcement notice</a>`;
  return e.record_id;
}

export function evidenceBlock(report: Report): Raw {
  const name = (id: string) => report.entities[id]?.name ?? id;
  const listings = listingsFor(report);
  const rows = Object.entries(listings).flatMap(([eid, ls]) => ls.map((l) => ({ eid, l })));
  const method = (m?: string) => (m === "lei" ? "LEI" : m === "uk-company-number" ? "UK company number" : m === "name+country" ? "Name and country" : m === "demo" ? "Demo data" : m === "record-id" ? "List record number" : (m ?? ""));
  return html`
    ${report.edges.length ? html`<h4 class="label">Ownership links (${report.edges.length})</h4>
    <p class="ev-note">Who owns what, and the public record each link comes from. Open a record to check it yourself. “Dated” is the record's own date: for GLEIF, when the parent link began.</p>
    <div class="scroll-x"><table class="table stack">
      <thead><tr><th>Owner</th><th>Owns</th><th>Share</th><th>Source</th><th>Kind of link</th><th>Record</th><th>Dated</th></tr></thead>
      <tbody>${report.edges.map((e) => html`<tr>
        <td class="wide" data-k="Owner">${name(e.owner)}</td><td class="wide" data-k="Owns">${name(e.owned)}</td>
        <td class="num" data-k="Share">${pct(e.min_pct, e.max_pct)}</td><td data-k="Source">${sourceName(e.source)}</td>
        <td class="wide sm" data-k="Kind of link">${e.basis}</td><td class="wide sm" data-k="Record">${recordLink(e)}</td>
        <td class="num sm" data-k="Dated">${e.as_of || "–"}</td></tr>`)}</tbody></table></div>` : ""}
    ${rows.length ? html`<h4 class="label">List matches (${rows.length})</h4>
    <p class="ev-note">Which owners are on a list, and how Fifty knows it is the same company.${rows.some((r) => r.l.review) ? " Review means the match rests on name and country alone: confirm it before relying on it." : ""}</p>
    <div class="scroll-x"><table class="table stack">
      <thead><tr><th>Company</th><th>List</th><th>Listed as</th><th>Programmes</th><th>How it was matched</th><th>Official source</th></tr></thead>
      <tbody>${rows.map(({ eid, l }) => html`<tr>
        <td class="wide" data-k="Company">${name(eid)}</td><td class="num" data-k="List">${l.list}</td>
        <td class="wide" data-k="Listed as">${l.name}</td><td class="sm" data-k="Programmes">${l.programs || "–"}</td>
        <td data-k="How it was matched">${method(l.method)}${l.review ? html`<span class="tag review" style="margin-left:6px">Review</span>` : ""}</td>
        <td class="wide sm" data-k="Official source">${l.fictional ? "None: fictional demo listing" : (l.url ?? l.source_url) ? html`<a href="${l.url ?? l.source_url}" rel="noopener">List page</a>` : "–"} ${l.record_id && !l.fictional ? html`· record <span title="${l.record_id}">${shortId(l.record_id)}</span>` : ""}</td></tr>`)}</tbody></table></div>` : ""}
    ${report.sources.length ? html`<p class="ev-note">Data as of: ${report.sources.map((s, i) => html`${i ? " · " : ""}<a href="${s.url}" rel="noopener">${s.name}</a> ${day(s.as_of)}`)}. Lists change; check the official list before acting.</p>` : ""}`;
}

/** "2026-12-05" -> "5 Dec 2026" */
export function day(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
}

export function targetHead(report: Report, ms: number): Raw {
  const t = report.target!;
  const lists = report.sources.find((s) => s.name === "US Consolidated Screening List");
  const e = report.entities[t.id] ?? {};
  const where = t.jurisdiction && t.jurisdiction !== "XX" ? t.jurisdiction : t.countries.join(", ");
  return html`<div class="result-head">
    <div><span class="label">Result for “${report.query}”</span>
      <h2 class="headline" id="result-title">${t.name}</h2>
      <div class="meta">
        ${t.kind === "listing" ? html`<span class="tag listed">Listed party</span>` : t.fictional ? "" : html`<span class="tag">${identifier(t.id, e) || "Company"}</span>`}
        ${where ? html`<span class="tag">${where}</span>` : ""}
        ${t.fictional ? html`<span class="tag fictional">Fictional demo data</span>` : ""}
        ${report.live?.fetched ? html`<span class="tag">From GLEIF's live register</span>` : ""}
        ${historical(report).length ? html`<span class="tag warn">Historical record</span>` : ""}
        ${lists ? html`<span class="tag">Lists of ${day(lists.as_of)}</span>` : ""}
        <span class="tag">Checked in ${ms} ms</span>
      </div></div>
  </div>`;
}

export function candidateQuery(c: Candidate) {
  if (c.id.startsWith("lei:")) return c.id.slice(4);
  if (c.id.startsWith("gb:")) return c.id.slice(3);
  return c.name;
}

export function candidates(report: Report): Raw {
  const msg = {
    no_exact_match: `Fifty has no exact match for “${report.query}”, so it gives no verdict. A near match is a different company until shown otherwise. Did you mean one of these?`,
    empty: "Type a company name, an LEI or a UK company number.",
    ambiguous: `Several different companies are called “${report.query}”. Pick the one you mean; each carries its own identifier.`,
    not_found: report.live?.searched
      ? `Neither the loaded data nor GLEIF's global register has a company called “${report.query}”, so Fifty gives no verdict. That isn't a clearance either.`
      : `Fifty has no record of “${report.query}”, so it gives no verdict. That isn't a clearance either: it only means the company isn't in the data loaded here.`,
  }[report.verdict as "no_exact_match" | "ambiguous" | "not_found" | "empty"];
  return html`<div class="result-head"><div><span class="label">Result for “${report.query}”</span>
      <h2 class="headline" id="result-title">${report.verdict === "ambiguous" ? "Which one?" : report.verdict === "not_found" ? "Not in Fifty's data" : report.verdict === "empty" ? "Nothing to check" : "No exact match"}</h2></div></div>
    <div class="block"><header><span class="label">(01) No verdict</span></header><div>
      <p class="notice">${msg}</p>
      ${report.live?.error ? html`<p class="muted coverage">GLEIF's register couldn't be reached (${report.live.error}), so only the loaded data was searched.</p>` : ""}
      ${report.verdict === "not_found" ? html`<p class="muted coverage">Fifty searches two places: the loaded data (every party on the US Consolidated Screening List, and the companies in their ownership chains from GLEIF and UK Companies House), then GLEIF's live register of companies with an LEI. Try the company's full legal name, its LEI, or its UK company number.</p>` : ""}
      ${report.alternatives.length ? html`<div class="cands">${report.alternatives.map((c) => html`
        <button class="cand" data-q="${candidateQuery(c)}"><div><div class="cand-name">${c.name}</div><div class="meta">
          <span class="tag${c.kind === "listing" ? " listed" : ""}">${c.kind === "listing" ? "Listed party" : identifier(c.id) || "Company"}</span>
          ${(c.jurisdiction && c.jurisdiction !== "XX") || c.countries.length ? html`<span class="tag">${c.jurisdiction && c.jurisdiction !== "XX" ? c.jurisdiction : c.countries.join(", ")}</span>` : ""}
          ${c.fictional ? html`<span class="tag fictional">Fictional</span>` : ""}</div></div>${raw(ARROW)}</button>`)}</div>` : ""}
    </div></div>`;
}

/** What the live GLEIF lookup did, in plain words. Empty when the company was already in the loaded data. */
export function liveBlock(report: Report): Raw {
  const live = report.live;
  if (!live?.fetched) return html``;
  const name = (id: string) => report.entities[id]?.name ?? id;
  const parents = live.links === 1 ? "1 parent link" : `${live.links} parent links`;
  const end = live.stoppedAt
    ? `The chain reaches ${name(live.stoppedAt)}, which is in the loaded data, so its list matches and its own owners count too.`
    : live.noParent
      ? `It ends at ${name(`lei:${live.noParent.lei}`)}: GLEIF reports no parent above it, because ${live.noParent.reason}.`
      : live.cutOff
        ? `Fifty stopped at ${name(`lei:${live.cutOff.lei}`)} because ${live.cutOff.reason}, so owners above it aren't counted.`
        : "";
  return html`<div class="block live-block"><header><span class="label">(01) Where this came from</span><h3 class="headline">Looked up live</h3>
      <p>The company wasn't in the loaded data, so Fifty sent the name you typed to GLEIF's public API (api.gleif.org) and added what it found to Relate for this check. Nothing else leaves this tab.</p></header>
    <div><p class="notice">GLEIF returned ${live.fetched === 1 ? "1 company" : `${live.fetched} companies`} and ${live.links ? parents : "no parent links"}. ${end}</p>
      <p class="notice muted">GLEIF records which company consolidates another in its accounts, not every shareholder. So a parent link counts as somewhere between 0% and 100%, never as an exact share.</p></div></div>`;
}

export { LEGEND };
