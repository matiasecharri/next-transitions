"use client";

import { createContext } from "react";

import type { ExitCallback, PageTransition, TransitionContext } from "./types.js";

export interface ProviderValue extends PageTransition {
  registerExit: (callback: ExitCallback) => () => void;
  /** Describes the navigation that brought `pathname` in, for enter callbacks. */
  getEnter: (pathname: string) => {
    context: TransitionContext;
    /** The page should appear in its final state. */
    isSkipped: boolean;
  };
  shouldAnimate: () => boolean;
}

export const PageTransitionContext = createContext<ProviderValue | null>(null);
