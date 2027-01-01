"use client";

import { usePathname } from "next/navigation";
import { useContext, useEffect, useLayoutEffect, useRef } from "react";

import { attempt, dispose, finish } from "./animations.js";
import { PageTransitionContext } from "./context.js";
import type { EnterCallback, ExitCallback, PageTransition } from "./types.js";

export const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

const useProvider = (hook: string) => {
  const value = useContext(PageTransitionContext);
  if (!value) {
    throw new Error(`[next-transitions] ${hook} must be used inside <TransitionProvider>`);
  }
  return value;
};

/**
 * Starts a transition from code, and tells whether one is playing.
 *
 * @example
 * ```tsx
 * const { phase, navigate } = usePageTransition();
 *
 * <button disabled={phase === "leaving"} onClick={() => navigate("/about")}>
 *   About
 * </button>
 * ```
 *
 * Read more: [usePageTransition](https://next-transitions.neatika.com/docs#use-page-transition)
 */
export const usePageTransition = (): PageTransition => {
  const { phase, navigate } = useProvider("usePageTransition");
  return { phase, navigate };
};

/**
 * Plays when the page is left. The route waits for the animations you return,
 * and the exits of every component run in parallel.
 *
 * Reach elements with `resolve` or `visible`, not with `ref.current`: on
 * back/forward the exit plays on a copy of the page.
 *
 * @example
 * ```tsx
 * const ref = useRef<HTMLHeadingElement>(null);
 *
 * usePageExit(({ resolve }) =>
 *   gsap.to(resolve(ref), { y: 80, opacity: 0, duration: 0.4 }),
 * );
 * ```
 *
 * Read more: [usePageExit](https://next-transitions.neatika.com/docs#use-page-exit)
 */
export const usePageExit = (callback: ExitCallback): void => {
  const { registerExit } = useProvider("usePageExit");
  const latest = useRef(callback);

  useIsomorphicLayoutEffect(() => {
    latest.current = callback;
  });

  useIsomorphicLayoutEffect(
    () => registerExit((context) => latest.current(context)),
    [registerExit],
  );
};

/**
 * Plays when the page is revealed: on first load, and after each transition once
 * the previous page is out of the way. Runs before the browser paints.
 *
 * Return the animations, or a cleanup function.
 *
 * @example
 * ```tsx
 * const ref = useRef<HTMLHeadingElement>(null);
 *
 * usePageEnter(() =>
 *   gsap.fromTo(ref.current, { y: 80, opacity: 0 }, { y: 0, opacity: 1 }),
 * );
 * ```
 *
 * Read more: [usePageEnter](https://next-transitions.neatika.com/docs#use-page-enter)
 */
export const usePageEnter = (callback: EnterCallback): void => {
  const { phase, getEnter, shouldAnimate } = useProvider("usePageEnter");
  const pathname = usePathname();
  const latest = useRef(callback);
  const result = useRef<ReturnType<EnterCallback>>(undefined);

  useIsomorphicLayoutEffect(() => {
    latest.current = callback;
  });

  useIsomorphicLayoutEffect(() => {
    // The incoming page mounts while the outgoing one is still animating.
    if (phase === "leaving") return;

    // Only reached twice by components that outlive the page, like a header.
    dispose(result.current);
    result.current = undefined;
    if (!shouldAnimate()) return;

    const { context, isSkipped } = getEnter(pathname);
    result.current = attempt("enter animation", () => latest.current(context));
    // Still created, because the start state may be hidden in CSS.
    if (isSkipped) finish(result.current);
    // `pathname` only describes the navigation; the phase is what triggers it.
  }, [phase, getEnter, shouldAnimate]);

  useIsomorphicLayoutEffect(
    () => () => {
      dispose(result.current);
      result.current = undefined;
    },
    [],
  );
};
