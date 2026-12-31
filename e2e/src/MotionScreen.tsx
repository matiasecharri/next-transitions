"use client";

import { TransitionLink, usePageEnter, usePageExit } from "@neatika/next-transitions";
import { animate, stagger } from "motion";
import { useRef } from "react";

/** The example of the docs, plus a stagger. */
export const MotionScreen = ({ name }: { name: string }) => {
  const box = useRef<HTMLDivElement>(null);

  usePageExit(({ resolve, visible }) => [
    animate(resolve(box)!, { opacity: 0, y: -40 }, { duration: 0.4 }),
    animate(visible(".line"), { x: 100 }, { duration: 0.2, delay: stagger(0.05) }),
  ]);

  usePageEnter(() =>
    animate(box.current!, { opacity: [0, 1], y: [40, 0] }, { duration: 0.4 }),
  );

  return (
    <div data-screen={name}>
      <div ref={box} data-box style={{ height: 200, background: "tomato" }}>
        <p className="line">one</p>
        <p className="line">two</p>
      </div>
      <TransitionLink href="/motion">to first</TransitionLink>{" "}
      <TransitionLink href="/motion/next">to next</TransitionLink>
    </div>
  );
};
