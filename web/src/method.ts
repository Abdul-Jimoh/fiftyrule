import evaluation from "./content/evaluation.json";
import stats from "./content/stats.json";
import { $, $$, html } from "./ui/dom";
import { focusIn, gsap, intro, reduced, reveals, ScrollTrigger, startMotion } from "./ui/motion";
import { fiftyLine, initLines, VERDICT_WORD } from "./ui/report";
import { mountShell } from "./ui/shell";

startMotion();
mountShell("method");
intro(() => {
  focusIn($("#page-title"), 0.1);
  if (!reduced) gsap.fromTo(".page-hero > .label", { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.9, ease: "expo.out" });
});

$("#trio").innerHTML = [
  { v: "restricted", lo: 55, hi: 60, t: "Both runs reach 50%", d: "Even the lowest figures add up to 50% or more." },
  { v: "cant_clear", lo: 25, hi: 50, t: "The runs straddle 50%", d: "A 25–50% band could fall on either side. Fifty names the fact that would settle it." },
  { v: "clear", lo: 10, hi: 45, t: "Both runs stay below", d: "Even the highest figures stay under 50%." },
].map((x) => html`<div data-reveal><span class="label">${VERDICT_WORD[x.v]}</span><h4>${x.t}</h4><p>${x.d}</p>${fiftyLine(x.lo, x.hi, x.v)}</div>`.html).join("");

const s = stats as any;
$("#stats").innerHTML = [
  [s.listings.toLocaleString("en"), "listed parties (SDN, Entity List, MEU List)"],
  [s.entities, "companies"],
  [s.owns, `ownership links: ${s.owns_by_source.GLEIF} GLEIF, ${s.owns_by_source["Companies House PSC"]} Companies House, ${s.owns_by_source.Declaration} declared`],
  [s.listed_as, `list matches: ${s.listed_by_method.lei} by LEI, ${s.listed_by_method["uk-company-number"]} by company number, ${s.listed_by_method["name+country"]} by name (review)`],
].map(([n, t]) => html`<div data-reveal><span class="readout">${n}</span><span class="label">${t}</span></div>`.html).join("");

const passed = evaluation.filter((r) => r.pass).length;
$("#eval-title").textContent = `${passed} of ${evaluation.length} cases pass.`;
$("#eval").innerHTML = html`<thead><tr><th>Case</th><th>What it tests</th><th>Expected (OFAC)</th><th>Fifty</th><th>Share</th><th>Pass</th></tr></thead>
  <tbody>${evaluation.map((r) => html`<tr><td class="wide" data-k="Case"><strong>${r.case}</strong></td><td class="wide sm" data-k="What it tests">${r.tests}</td>
    <td data-k="Expected">${VERDICT_WORD[r.expected] ?? r.expected}</td><td data-k="Fifty">${VERDICT_WORD[r.got] ?? r.got}</td>
    <td class="num" data-k="Share">${r.range.replace("-", "–")}</td><td data-k="Pass" class="${r.pass ? "pass" : "fail"}">${r.pass ? "Pass" : "Fail"}</td></tr>`)}</tbody>`.html;

ScrollTrigger.create({ trigger: "#trio", start: "top 85%", once: true, onEnter: () => initLines($("#trio"), true) });

const links = $$<HTMLAnchorElement>(".toc a");
for (const a of links) {
  const sec = document.querySelector(a.hash)!;
  ScrollTrigger.create({ trigger: sec, start: "top 40%", end: "bottom 40%",
    onToggle: (st) => st.isActive && links.forEach((l) => l.classList.toggle("on", l === a)) });
}
reveals();
