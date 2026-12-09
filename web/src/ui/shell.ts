// Navigation, mobile menu and footer, shared by every page.
import { gsap } from "gsap";
import stats from "../content/stats.json";
import { $, ARROW } from "./dom";
import { lenis } from "./motion";

export const REPO = "https://github.com/Abdul-Jimoh/fiftyrule";
type Page = "check" | "method" | "agents";

const LINKS: [Page, string, string][] = [
  ["check", "Check", "./"],
  ["method", "Method", "./method.html"],
  ["agents", "Agents", "./agents.html"],
];

export function mountShell(page: Page) {
  const cur = (p: Page) => (p === page ? ' aria-current="page"' : "");
  document.body.insertAdjacentHTML("afterbegin", `
    <a class="skip" href="#main">Skip to content</a>
    <header class="nav" id="nav">
      <a class="brand" href="./" aria-label="Fifty, home"><span class="marker" aria-hidden="true"></span>Fifty</a>
      <nav aria-label="Main"><ul class="nav-links">
        ${LINKS.map(([p, t, h]) => `<li><a href="${h}"${cur(p)}>${t}</a></li>`).join("")}
        <li><a href="./#examples">Examples</a></li>
      </ul></nav>
      <div class="nav-end">
        <a class="pill gh" href="${REPO}" rel="noopener">GitHub ${ARROW}</a>
        <button class="pill menu-btn" id="menu-btn" aria-expanded="false" aria-controls="sheet" aria-label="Menu"><span></span></button>
      </div>
    </header>
    <div class="sheet" id="sheet" aria-hidden="true">
      <ul>
        ${LINKS.map(([p, t, h]) => `<li><a href="${h}"${cur(p)}>${t}</a></li>`).join("")}
        <li><a href="./#examples">Examples</a></li>
        <li><a href="${REPO}" rel="noopener">GitHub</a></li>
      </ul>
      <p class="label" style="color:var(--on-night-2)">Research tool, not legal advice.</p>
    </div>`);

  document.body.insertAdjacentHTML("beforeend", `
    <footer class="footer">
      <div class="wrap">
        <div class="footer-top">
          <p class="footer-brand" aria-hidden="true">Fifty</p>
          <p>Research tool, not legal advice. Check the official lists before acting.</p>
        </div>
        <div class="footer-cols">
          <div><span class="label">Pages</span><ul>
            ${LINKS.map(([, t, h]) => `<li><a href="${h}">${t}</a></li>`).join("")}
            <li><a href="./#examples">Examples</a></li></ul></div>
          <div><span class="label">Sources</span><ul>
            <li><a href="https://www.trade.gov/consolidated-screening-list" rel="noopener">Consolidated Screening List</a></li>
            <li><a href="https://www.gleif.org/en/lei-data/gleif-golden-copy" rel="noopener">GLEIF golden copy</a></li>
            <li><a href="https://download.companieshouse.gov.uk/en_pscdata.html" rel="noopener">Companies House PSC</a></li>
            <li><a href="https://ofac.treasury.gov/faqs/topic/1521" rel="noopener">OFAC FAQs 398–402</a></li></ul></div>
          <div><span class="label">Project</span><ul>
            <li><a href="${REPO}" rel="noopener">Source code</a></li>
            <li><a href="${REPO}/blob/main/LICENSE" rel="noopener">Apache-2.0 licence</a></li>
            <li><a href="https://relatedb.ai" rel="noopener">Built on Relate</a></li></ul></div>
          <div><span class="label">In this tab</span>
            <p>${stats.listings.toLocaleString("en")} listed parties, ${stats.entities.toLocaleString("en")} companies and ${stats.owns} ownership links, loaded into Relate WASM in your browser. Checks run here; only a name that isn't in the loaded data is sent to api.gleif.org.</p></div>
        </div>
        <div class="footer-base label"><span>Fifty · ${new Date().getFullYear()}</span><span>OFAC 50 Percent Rule · BIS Affiliates Rule</span></div>
      </div>
    </footer>`);

  const nav = $("#nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 12);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const btn = $<HTMLButtonElement>("#menu-btn");
  const sheet = $("#sheet");
  let open = false;
  const toggle = (to = !open) => {
    open = to;
    document.documentElement.classList.toggle("menu-open", open);
    btn.setAttribute("aria-expanded", String(open));
    sheet.setAttribute("aria-hidden", String(!open));
    if (open) lenis()?.stop();
    else lenis()?.start();
    gsap.killTweensOf(sheet);
    if (open) {
      gsap.set(sheet, { visibility: "visible" });
      gsap.to(sheet, { clipPath: "inset(0 0 0% 0)", duration: 0.7, ease: "expo.out" });
      gsap.fromTo(sheet.querySelectorAll("li"), { yPercent: 60, opacity: 0 },
        { yPercent: 0, opacity: 1, duration: 0.7, stagger: 0.05, ease: "expo.out", delay: 0.1 });
    } else {
      gsap.to(sheet, { clipPath: "inset(0 0 100% 0)", duration: 0.5, ease: "expo.inOut",
        onComplete: () => gsap.set(sheet, { visibility: "hidden" }) });
    }
  };
  btn.addEventListener("click", () => toggle());
  sheet.addEventListener("click", (e) => (e.target as Element).closest("a") && toggle(false));
  window.addEventListener("keydown", (e) => e.key === "Escape" && open && toggle(false));
  matchMedia("(min-width: 901px)").addEventListener("change", (e) => e.matches && open && toggle(false));
}
