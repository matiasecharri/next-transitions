import type { AnimationResult } from "./types.js";

interface Controls {
  progress?: (value: number) => unknown;
  complete?: () => unknown;
  revert?: () => unknown;
  cancel?: () => unknown;
  kill?: () => unknown;
}

/** Runs code of the site. If it throws, the page still has to change. */
export const attempt = <T>(what: string, run: () => T): T | undefined => {
  try {
    return run();
  } catch (error) {
    console.error(`[next-transitions] ${what} failed`, error);
    return undefined;
  }
};

const toList = (result: unknown): unknown[] =>
  (Array.isArray(result) ? result : [result]).filter(Boolean);

const isWebAnimation = (value: unknown): value is Animation =>
  typeof Animation !== "undefined" && value instanceof Animation;

/** Resolves once every animation is over, however it ended. */
export const whenFinished = (results: AnimationResult[]): Promise<unknown> =>
  Promise.allSettled(
    results
      .flatMap(toList)
      .map((item) => (isWebAnimation(item) ? item.finished : item)),
  );

/**
 * Stops an animation and drops the styles it left behind.
 *
 * Undoing instead of merely stopping keeps every library consistent (cancelling
 * a Web Animation always undoes it), and means an exit on something that
 * outlives the page, such as a header, can never leave it stuck hidden.
 */
export const dispose = (result: unknown): void => {
  if (typeof result === "function") {
    attempt("cleanup", () => result());
    return;
  }

  // One by one, so that an error does not leave the rest in place.
  for (const item of toList(result)) attempt("undoing an animation", () => undo(item));
};

const undo = (item: unknown): void => {
  if (isWebAnimation(item)) {
    // Cancelling rejects `finished`; nobody is listening for that any more.
    item.finished.catch(() => {});
    item.cancel();
    return;
  }

  const controls = item as Controls;
  if (controls.revert) controls.revert();
  else if (controls.cancel) controls.cancel();
  else controls.kill?.();
};

/** Jumps to the last frame, for content that should simply be there. */
export const finish = (result: unknown): void => {
  for (const item of toList(result)) {
    attempt("finishing an animation", () => complete(item));
  }
};

const complete = (item: unknown): void => {
  if (isWebAnimation(item)) {
    // Endless animations have no last frame. They just keep running.
    if (item.effect?.getComputedTiming().endTime !== Infinity) item.finish();
    return;
  }

  const controls = item as Controls;
  if (controls.complete) controls.complete();
  else controls.progress?.(1);
};

export const prefersReducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
