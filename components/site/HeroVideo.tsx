"use client";

import { useSyncExternalStore } from "react";

/** Wide, landscape screens. Phones and tall screens keep the still painting. */
const DESKTOP = "(min-width: 900px) and (min-aspect-ratio: 1/1)";
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void) {
  const queries = [window.matchMedia(DESKTOP), window.matchMedia(REDUCED_MOTION)];
  for (const q of queries) q.addEventListener("change", onChange);
  return () => {
    for (const q of queries) q.removeEventListener("change", onChange);
  };
}

/** "desktop" plays the loop, "still" shows its first frame for reduced motion, "none" is a phone. */
function snapshot() {
  if (!window.matchMedia(DESKTOP).matches) return "none";
  return window.matchMedia(REDUCED_MOTION).matches ? "still" : "desktop";
}

/**
 * The silent five-second loop that replaces the still painting on desktop screens. Phones never download it. It sits
 * over the painting, so the page is complete before it loads.
 */
export function HeroVideo() {
  const mode = useSyncExternalStore(subscribe, snapshot, () => "none");
  if (mode === "none") return null;
  return (
    <video
      className="hero__video"
      poster="/video/home-poster.webp"
      autoPlay={mode === "desktop"}
      loop
      muted
      playsInline
      preload="auto"
      aria-hidden="true"
      tabIndex={-1}
    >
      <source src="/video/home.webm" type="video/webm" />
      <source src="/video/home.mp4" type="video/mp4" />
    </video>
  );
}
