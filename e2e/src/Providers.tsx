"use client";

import {
  TransitionProvider,
  type TransitionProviderProps,
} from "@neatika/next-transitions";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

type Modes = Pick<TransitionProviderProps, "browserExit" | "browserEnter">;

declare global {
  interface Window {
    log: string[];
    /** Which way each exit and enter was told to go. */
    directions: string[];
    setModes: (modes: Modes) => void;
  }
}

export const log = (entry: string) => {
  (window.log ??= []).push(entry);
};

export const logDirection = (entry: string) => {
  (window.directions ??= []).push(entry);
};

export const Providers = ({ children }: { children: ReactNode }) => {
  const [modes, setModes] = useState<Modes>({});

  useLayoutEffect(() => {
    window.setModes = (next) => flushSync(() => setModes(next));
  }, []);

  return (
    <TransitionProvider
      {...modes}
      onLeave={({ from, to, trigger }) => log(`leave ${from}>${to} ${trigger}`)}
      onReveal={({ from, to, trigger }) => log(`reveal ${from}>${to} ${trigger}`)}
    >
      {children}
    </TransitionProvider>
  );
};
