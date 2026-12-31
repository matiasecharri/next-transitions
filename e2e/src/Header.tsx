"use client";

import gsap from "gsap";
import { usePageExit } from "@neatika/next-transitions";
import { useRef } from "react";

/** Outlives every page and has an exit, but nothing that would bring it back. */
export const Header = () => {
  const native = useRef<HTMLSpanElement>(null);
  const tweened = useRef<HTMLSpanElement>(null);

  usePageExit(() => [
    native.current!.animate({ opacity: 0 }, { duration: 300, fill: "forwards" }),
    gsap.to(tweened.current, { y: 40, opacity: 0, duration: 0.3 }),
  ]);

  return (
    <header data-header style={{ position: "fixed", right: 0, zIndex: 1 }}>
      <span ref={native} style={{ display: "inline-block" }}>one</span>
      <span ref={tweened} style={{ display: "inline-block" }}>two</span>
    </header>
  );
};
