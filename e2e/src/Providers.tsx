"use client";

import {
  TransitionProvider,
  type TransitionProviderProps,
} from "@neatika/next-transitions";
import type { useRouter } from "next/navigation";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

type AppRouterInstance = ReturnType<typeof useRouter>;
type Modes = Pick<TransitionProviderProps, "root" | "browserExit" | "browserEnter">;

declare global {
  interface Window {
    log: string[];
    /** Which way each exit and enter was told to go. */
    directions: string[];
    setModes: (modes: Modes) => void;
    navigate: (href: string) => void;
    navigateInTransition: (href: string) => void;
    router: AppRouterInstance;
    /** The callback that throws, to check that the page survives it. */
    broken?: "onLeave" | "onReveal" | "enter" | "cleanup" | "revert" | "complete";
  }
}

export const log = (entry: string) => {
  (window.log ??= []).push(entry);
};

export const logDirection = (entry: string) => {
  (window.directions ??= []).push(entry);
};

export const breakIf = (callback: Window["broken"]) => {
  if (window.broken === callback) throw new Error(`broken ${callback}`);
};

export const Providers = ({ children }: { children: ReactNode }) => {
  const [modes, setModes] = useState<Modes>({});

  useLayoutEffect(() => {
    window.setModes = (next) => flushSync(() => setModes(next));
  }, []);

  return (
    <TransitionProvider
      {...modes}
      onLeave={({ from, to, trigger }) => {
        log(`leave ${from}>${to} ${trigger}`);
        breakIf("onLeave");
      }}
      onReveal={({ from, to, trigger }) => {
        log(`reveal ${from}>${to} ${trigger}`);
        breakIf("onReveal");
      }}
    >
      {children}
    </TransitionProvider>
  );
};
