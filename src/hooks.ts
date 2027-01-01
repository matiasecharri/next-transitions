"use client";

import { usePathname } from "next/navigation";
import { useContext, useEffect, useLayoutEffect, useRef } from "react";

import { attempt, dispose, finish } from "./animations.js";
import { PageTransitionContext } from "./context.js";
import type { EnterCallback, ExitCallback } from "./types.js";

export const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

const useProvider = (hook: string) => {
  const value = useContext(PageTransitionContext);
  if (!value) {
    throw new Error(`[next-transitions] ${hook} must be used inside <TransitionProvider>`);
  }
  return value;
};

/** Current phase, plus `navigate()` for transitions not started by a link. */
export const usePageTransition = () => {
  const { phase, navigate } = useProvider("usePageTransition");
  return { phase, navigate };
};

/**
 * Plays when the page is left. Works in any client component: every exit
 * registered at that moment runs in parallel, and the route waits for all of
 * the animations they return.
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
