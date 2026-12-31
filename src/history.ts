import type { TransitionDirection } from "./types.js";

/** The part of the Navigation API used here. TypeScript may not know it yet. */
interface NavigationApi {
  currentEntry: { index: number } | null;
}

const KEY = "__transitionPosition";

const readIndex = (): number | undefined =>
  (window as unknown as { navigation?: NavigationApi }).navigation?.currentEntry
    ?.index;

const readMark = (state: unknown): number | undefined => {
  const mark = (state as Record<string, unknown> | null)?.[KEY];
  return typeof mark === "number" ? mark : undefined;
};

/**
 * Remembers where the visitor is in the session history. `popstate` says that
 * they moved, but not which way.
 *
 * The Navigation API knows the position of every entry. Browsers from before
 * 2026 may not have it, so for them the position is written in the entry's state.
 */
export const createHistoryPosition = () => {
  let position = 0;

  return {
    /** An entry was added after the current one. */
    push: () => {
      position += 1;
    },

    /** Call it once the current entry has its final state. */
    sync: () => {
      const known = readIndex() ?? readMark(window.history.state);
      if (known !== undefined) {
        position = known;
        return;
      }
      try {
        // Through the prototype, because Next patches this method.
        History.prototype.replaceState.call(
          window.history,
          { ...window.history.state, [KEY]: position },
          "",
        );
      } catch {
        // Safari limits how often this can be called. The entry stays unknown.
      }
    },

    /** Which way a `popstate` went. An unknown entry counts as going back. */
    traverse: (event: PopStateEvent): TransitionDirection => {
      const next = readIndex() ?? readMark(event.state);
      if (next === undefined) return "back";
      const direction = next > position ? "forward" : "back";
      position = next;
      return direction;
    },
  };
};
