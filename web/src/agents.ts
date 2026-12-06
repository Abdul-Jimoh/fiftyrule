import { $, $$ } from "./ui/dom";
import { focusIn, gsap, intro, reduced, reveals, ScrollTrigger, startMotion } from "./ui/motion";
import { mountShell } from "./ui/shell";

startMotion();
mountShell("agents");
intro(() => {
  focusIn($("#page-title"), 0.1);
  if (!reduced) gsap.fromTo(".page-hero > .label", { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.9, ease: "expo.out" });
});

$("#sample").textContent = JSON.stringify({
  verdict: "restricted",
  target: { kind: "entity", id: "demo:harbor-light-trading", name: "Harbor Light Trading", fictional: true },
  rules: [
    { rule: "OFAC", verdict: "restricted", lo: 55, hi: 55,
      paths: [["demo:corvane-industrial-group", "demo:harbor-light-trading"],
        ["demo:meridian-tide-shipping", "demo:pearl-holdings", "demo:harbor-light-trading"]], settle: [] },
    { rule: "BIS", verdict: "clear", lo: 0, hi: 0, paths: [], settle: [] },
  ],
  disclaimer: "Research tool, not legal advice. Check the official lists before acting.",
}, null, 2);

for (const pre of $$("pre.code")) {
  const b = document.createElement("button");
  b.className = "pill copy";
  b.type = "button";
  b.textContent = "Copy";
  b.addEventListener("click", async () => {
    await navigator.clipboard.writeText(pre.textContent ?? "");
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = "Copy"), 1400);
  });
  pre.parentElement!.appendChild(b);
}

const links = $$<HTMLAnchorElement>(".toc a");
for (const a of links) {
  const sec = document.querySelector(a.hash)!;
  ScrollTrigger.create({ trigger: sec, start: "top 40%", end: "bottom 40%",
    onToggle: (st) => st.isActive && links.forEach((l) => l.classList.toggle("on", l === a)) });
}
reveals();
