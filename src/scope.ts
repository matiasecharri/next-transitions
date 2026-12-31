import type { TransitionContext, TransitionInfo } from "./types.js";

const isOnScreen = (element: Element): boolean => {
  const { top, bottom, left, right, width, height } =
    element.getBoundingClientRect();

  // An empty box is collapsed or `display: none`.
  if (!width && !height) return false;

  return (
    bottom > 0 &&
    top < window.innerHeight &&
    right > 0 &&
    left < window.innerWidth
  );
};

export const createTransitionContext = (
  info: TransitionInfo,
  root: HTMLElement,
  copies?: Map<Element, Element>,
): TransitionContext => ({
  ...info,
  root,
  visible: <T extends Element>(selector: string) =>
    Array.from(root.querySelectorAll<T>(selector)).filter(isOnScreen),
  resolve: <T extends Element>(target: { current: T | null } | T | null) => {
    const element = target && "current" in target ? target.current : target;
    if (!element) return null;
    return (copies?.get(element) as T | undefined) ?? element;
  },
});
