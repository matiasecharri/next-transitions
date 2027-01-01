import type { RefObject } from "react";

export type TransitionPhase = "idle" | "leaving";

/**
 * What caused the page to change:
 * - `load`: first page of the visit, nothing left
 * - `link`: `TransitionLink` or `navigate()`
 * - `browser`: back / forward (buttons, gestures, `history.back()`)
 * - `router`: anything that bypassed the transition (`next/link`, `router.push`)
 */
export type TransitionTrigger = "load" | "link" | "browser" | "router";

/**
 * Which way the visitor moves through the browser's history. Everything that is
 * not the back button counts as `forward`.
 */
export type TransitionDirection = "forward" | "back";

export interface TransitionInfo {
  /** Pathname being left, without `basePath`. `null` on first load. */
  from: string | null;
  /** Pathname being entered, without `basePath`. */
  to: string;
  /**
   * What caused the change: `link`, `browser` (back/forward), `router`
   * (`next/link`, `router.push`) or `load` (first page of the visit).
   */
  trigger: TransitionTrigger;
  /** `back` only when `trigger` is `browser` and the visitor went back. */
  direction: TransitionDirection;
  /**
   * The browser already animated this navigation itself, as phones do for the
   * swipe-back gesture. Always `false` when `trigger` is not `browser`.
   */
  hasUAVisualTransition: boolean;
}

export interface TransitionContext extends TransitionInfo {
  /**
   * The element that holds the page. On a back/forward exit it is a frozen copy
   * of the outgoing page, so always query from here, never from `document`.
   */
  root: HTMLElement;
  /** Elements in `root` matching `selector` that are currently on screen. */
  visible: <T extends Element = HTMLElement>(selector: string) => T[];
  /**
   * The on-screen version of an element you hold a ref to. Returns the element
   * itself, or its copy during a back/forward exit.
   */
  resolve: <T extends Element>(target: RefObject<T | null> | T | null) => T | null;
}

/**
 * Anything that can be awaited: a promise, a Web Animation, a GSAP tween or
 * timeline, Motion's `animate()` controls.
 */
export type TransitionAnimation =
  | Animation
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | { then: (onFulfilled: () => any) => unknown };

export type AnimationResult =
  | TransitionAnimation
  | ReadonlyArray<TransitionAnimation | null | undefined | false>
  | null
  | undefined
  | void;

export type ExitCallback = (context: TransitionContext) => AnimationResult;

/** May return animations, or a cleanup function, both undone on unmount. */
export type EnterCallback = (
  context: TransitionContext,
) => AnimationResult | (() => void);

export interface NavigateOptions {
  /**
   * Replace the current history entry instead of adding one.
   *
   * @defaultValue `false`
   */
  replace?: boolean;
  /**
   * Set to `false` to keep the scroll position.
   *
   * @defaultValue `true`
   */
  scroll?: boolean;
}

export interface PageTransition {
  /**
   * `leaving` while the page is left, until the next one is revealed. `idle` the
   * rest of the time. In CSS, `html[data-page-transition="leaving"]`.
   */
  phase: TransitionPhase;
  /**
   * Goes to `href` with a transition, like a `TransitionLink`.
   *
   * @example
   * ```tsx
   * navigate("/about", { replace: true });
   * ```
   */
  navigate: (href: string, options?: NavigateOptions) => void;
}

export interface BrowserNavigation {
  /** Pathname being left, without `basePath`. */
  from: string;
  /** Pathname being entered, without `basePath`. */
  to: string;
  /** Whether the visitor went back or forward. */
  direction: TransitionDirection;
  /** The browser already animated this navigation itself (swipe back). */
  hasUAVisualTransition: boolean;
}

/**
 * Whether back/forward plays an animation:
 * - `auto`: yes, unless the browser already animated the navigation (swipe back)
 * - `always` / `never`
 * - a function, to decide per navigation
 */
export type BrowserAnimation =
  | "auto"
  | "always"
  | "never"
  | ((navigation: BrowserNavigation) => boolean);
