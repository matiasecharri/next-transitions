"use client";

import gsap from "gsap";
import Link from "next/link";
import { TransitionLink, usePageEnter, usePageExit } from "@neatika/next-transitions";
import { useEffect, useRef } from "react";

import { breakIf, log, logDirection } from "./Providers";

/** `then` of an animation that is over already. */
const done = (resolve: () => void) => resolve();

/** A tall page whose box fades with the browser's API and title with GSAP. */
export const Screen = ({ name }: { name: string }) => {
  const box = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const context = canvas.current!.getContext("2d")!;
    context.fillStyle = "rgb(255, 0, 0)";
    context.fillRect(0, 0, 10, 10);
  }, []);

  usePageExit(({ root, resolve, trigger, direction }) => {
    logDirection(`exit ${name} ${direction}`);
    const target = resolve(box)!;
    log(`exit ${name} ${trigger} ${target === box.current ? "live" : "copy"}`);
    return [
      target.animate({ opacity: [1, 0] }, { duration: 400, fill: "forwards" }),
      gsap.to(root.querySelector("h1"), { x: 100, duration: 0.4 }),
    ];
  });

  usePageEnter(({ from, trigger, direction }) => {
    logDirection(`enter ${name} ${direction}`);
    log(`enter ${name} from=${from} ${trigger}`);
    breakIf("enter");
    if (window.broken === "cleanup") return () => breakIf("cleanup");
    if (window.broken === "revert") return { then: done, revert: () => breakIf("revert") };
    if (window.broken === "complete") {
      return { then: done, complete: () => breakIf("complete") };
    }
    return [
      box.current!.animate({ opacity: [0, 1] }, { duration: 300 }),
      gsap.fromTo(title.current, { y: 50 }, { y: 0, duration: 0.2, delay: 0.1 }),
    ];
  });

  return (
    <div data-screen={name}>
      <div data-sticky style={{ position: "sticky", top: 0 }}>
        sticky
      </div>
      <h1 ref={title}>{name}</h1>
      <div ref={box} data-box style={{ height: 200, background: "tomato" }} />
      <div data-spin className="spin" />
      <canvas ref={canvas} width={10} height={10} />
      <input data-input />
      <div style={{ height: 1500 }} />
      <TransitionLink href="/b">to b</TransitionLink>{" "}
      <TransitionLink href="/">to home</TransitionLink>{" "}
      <TransitionLink href="/slow">to slow</TransitionLink>{" "}
      <TransitionLink href="/go">to redirect</TransitionLink>{" "}
      <TransitionLink href="/loads">to loads</TransitionLink>{" "}
      <TransitionLink href="/b#anchor">to anchor</TransitionLink>{" "}
      <TransitionLink href="?q=1">to query</TransitionLink>{" "}
      <TransitionLink href="/b" replace>
        replace b
      </TransitionLink>{" "}
      <Link href="/b">plain b</Link>{" "}
      <Link href="/">plain home</Link>{" "}
      <Link href="/slow">plain slow</Link>{" "}
      <Link href="?q=2">plain query</Link>
      <div id="anchor" style={{ height: 1500 }}>
        anchor
      </div>
    </div>
  );
};
