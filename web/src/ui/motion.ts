// Smooth scrolling (Lenis) and reveal animations (GSAP). Both step aside when the visitor prefers reduced motion.
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import "lenis/dist/lenis.css";

gsap.registerPlugin(ScrollTrigger);

export const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
let instance: Lenis | null = null;
export const lenis = () => instance;

declare global {
  interface Window {
    __fiftyBooted?: boolean;
  }
}

export function startMotion() {
  window.__fiftyBooted = true;
  if (reduced) return;
  document.documentElement.classList.add("js-motion");
  instance = new Lenis({ lerp: 0.1, wheelMultiplier: 1, touchMultiplier: 1 });
  instance.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((t) => instance?.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href*="#"]');
    if (!a || a.origin !== location.origin || a.pathname !== location.pathname || !a.hash) return;
    const target = document.querySelector(a.hash);
    if (!target) return;
    e.preventDefault();
    scrollToEl(target as HTMLElement);
    history.replaceState(null, "", a.hash);
  });
}

export function scrollToEl(el: HTMLElement, offset = 0) {
  const top = el.getBoundingClientRect().top + window.scrollY - offset;
  if (instance) instance.scrollTo(top, { duration: 1.2, easing: (t) => 1 - Math.pow(1 - t, 4) });
  else window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
}

/** Fades elements marked data-reveal up into view as they scroll in. */
export function reveals(root: ParentNode = document) {
  const els = [...root.querySelectorAll<HTMLElement>("[data-reveal]")];
  if (reduced) {
    els.forEach((el) => (el.style.opacity = "1"));
    return;
  }
  els.forEach((el) => {
    gsap.fromTo(el, { opacity: 0, y: 28 }, {
      opacity: 1, y: 0, duration: 1.1, ease: "expo.out",
      delay: Number(el.dataset.reveal) || 0,
      scrollTrigger: { trigger: el, start: "top 90%", once: true },
    });
  });
}

/** Rises each word (.w > span, inside an overflow-hidden .w) into place. */
export function riseLines(el: HTMLElement, delay = 0) {
  if (reduced) return;
  const inner = el.querySelectorAll<HTMLElement>(".w > span");
  gsap.fromTo(inner, { yPercent: 135 }, {
    yPercent: 0, duration: 1.3, ease: "expo.out", stagger: 0.09, delay,
    // once in place, stop clipping so nothing (descenders, the rolling word) is cut
    onComplete: () => el.querySelectorAll(".w").forEach((w) => w.classList.add("risen")),
  });
}

/** Characters come in from a blur, the way a word comes into focus. */
export function focusIn(el: HTMLElement, delay = 0) {
  if (reduced) return;
  const text = el.textContent ?? "";
  el.setAttribute("aria-label", text);
  el.innerHTML = [...text].map((c) => `<span class="ch" aria-hidden="true">${c === " " ? "&nbsp;" : c}</span>`).join("");
  gsap.fromTo(el.querySelectorAll(".ch"), { opacity: 0, filter: "blur(14px)", yPercent: 18 },
    { opacity: 1, filter: "blur(0px)", yPercent: 0, duration: 0.9, ease: "expo.out", stagger: 0.035, delay,
      clearProps: "filter" });
}

/**
 * Runs a page's intro once the fonts are in (or after 1.5 s), then lifts the boot curtain set by the inline script
 * in the page head. `fn` sets its own start states first, so the first visible frame is already the designed one.
 */
export function intro(fn: () => void) {
  const fonts = Promise.race([document.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]);
  return fonts.then(() => {
    fn();
    if (!reduced) gsap.fromTo(".nav", { opacity: 0 }, { opacity: 1, duration: 0.8, ease: "power2.out" });
    document.documentElement.classList.remove("booting");
  });
}

export { gsap, ScrollTrigger };
