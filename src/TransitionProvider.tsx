"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { dispose, prefersReducedMotion, whenFinished } from "./animations.js";
import { PageTransitionContext, type ProviderValue } from "./context.js";
import { createGhost, type Ghost } from "./ghost.js";
import { createHistoryPosition } from "./history.js";
import { useIsomorphicLayoutEffect } from "./hooks.js";
import { createTransitionContext } from "./scope.js";
import type {
  AnimationResult,
  BrowserAnimation,
  BrowserNavigation,
  ExitCallback,
  NavigateOptions,
  TransitionInfo,
  TransitionPhase,
} from "./types.js";

export interface TransitionProviderProps {
  children: ReactNode;
  /** Selector of the element that wraps the page. */
  root?: string;
  /** Whether browser back/forward plays the exit animation. */
  browserExit?: BrowserAnimation;
  /** Whether browser back/forward plays the enter animation. */
  browserEnter?: BrowserAnimation;
  /** Longest an exit may hold the navigation back, in ms. */
  maxExitMs?: number;
  /** Longest to wait for the next page before falling back to a full load, in ms. */
  maxCommitMs?: number;
  /** Skip every animation for users who ask for reduced motion. */
  respectReducedMotion?: boolean;
  /** The outgoing page is about to animate out. */
  onLeave?: (info: TransitionInfo) => void;
  /** The next page is in place and about to animate in. */
  onReveal?: (info: TransitionInfo) => void;
}

/** One trip from a page to the next. At most one exists at a time. */
interface Navigation {
  info: TransitionInfo;
  /** Where to go once the exit ends. `null` when the browser already went. */
  target: { href: string; url: URL; options: NavigateOptions } | null;
  isExitDone: boolean;
  /** The next page appears in its final state. */
  skipsEnter: boolean;
  isPushed: boolean;
  /** The history entry of the target exists already. See `claimEntry`. */
  hasEntry: boolean;
  /** React has acknowledged the push, so "not pending" now means "committed". */
  wasPending: boolean;
  animations: AnimationResult[];
  ghost: Ghost | null;
  commitTimer?: ReturnType<typeof setTimeout>;
}

const trimSlash = (path: string) => path.replace(/\/+$/, "") || "/";
const isAllowed = (mode: BrowserAnimation, navigation: BrowserNavigation) =>
  typeof mode === "function"
    ? mode(navigation)
    : mode === "always" ||
      (mode === "auto" && !navigation.hasUAVisualTransition);
const isSamePath = (a: string, b: string) => trimSlash(a) === trimSlash(b);

/**
 * Keeps the outgoing page on screen until its exit animation has finished.
 *
 *   link          new URL -> exit on the live page -> route changes -> reveal
 *   back/forward  exit on a frozen copy, page swaps underneath -> reveal
 *
 * Mount it in a layout, around the element matched by `root`.
 */
export const TransitionProvider = ({
  children,
  root = "main",
  browserExit = "auto",
  browserEnter = "auto",
  maxExitMs = 1500,
  maxCommitMs = 10_000,
  respectReducedMotion = true,
  onLeave,
  onReveal,
}: TransitionProviderProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();
  const [phase, setPhase] = useState<TransitionPhase>("idle");

  const settings = useRef({
    root,
    browserExit,
    browserEnter,
    maxExitMs,
    maxCommitMs,
    respectReducedMotion,
    onLeave,
    onReveal,
  });
  const exits = useRef(new Set<ExitCallback>());
  const navigation = useRef<Navigation | null>(null);
  const committed = useRef({ pathname, isPending });
  const lastEnter = useRef<{ info: TransitionInfo; isSkipped: boolean }>({
    info: {
      from: null,
      to: pathname,
      trigger: "load",
      direction: "forward",
      hasUAVisualTransition: false,
    },
    isSkipped: false,
  });
  const basePath = useRef("");
  const scroll = useRef({ x: 0, y: 0 });
  const [position] = useState(createHistoryPosition);

  const getRoot = useCallback(
    () =>
      document.querySelector<HTMLElement>(settings.current.root) ??
      document.body,
    [],
  );

  const shouldAnimate = useCallback(
    () => !(settings.current.respectReducedMotion && prefersReducedMotion()),
    [],
  );

  /** `location.pathname` the way `usePathname()` reports it. */
  const getLocationPath = useCallback(() => {
    const path = window.location.pathname;
    return path.startsWith(basePath.current)
      ? path.slice(basePath.current.length) || "/"
      : path;
  }, []);

  /** Uncovers the new page. `isInEffect` when React is already committing. */
  const reveal = useCallback(
    (nav: Navigation, isInEffect: boolean) => {
      navigation.current = null;
      clearTimeout(nav.commitTimer);

      // Redirects can land somewhere other than the address asked for.
      nav.info = { ...nav.info, to: committed.current.pathname };
      lastEnter.current = { info: nav.info, isSkipped: nav.skipsEnter };

      nav.animations.forEach(dispose);
      nav.ghost?.remove();

      const page = getRoot();
      // Back/forward is left to the browser, which restores the old position.
      if (nav.target && nav.target.options.scroll !== false) {
        const { hash } = nav.target.url;
        const anchor =
          hash && document.getElementById(decodeURIComponent(hash.slice(1)));
        if (anchor) anchor.scrollIntoView({ behavior: "instant" });
        else window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
      scroll.current = { x: window.scrollX, y: window.scrollY };

      // The clicked link is gone, which drops focus back to the document start.
      if (document.activeElement === document.body && page !== document.body) {
        if (!page.hasAttribute("tabindex")) {
          page.tabIndex = -1;
          page.style.outline = "none";
        }
        page.focus({ preventScroll: true });
      }

      settings.current.onReveal?.(nav.info);

      // The enter animations have to set their first frame before the browser
      // paints the uncovered page.
      if (isInEffect) setPhase("idle");
      else flushSync(() => setPhase("idle"));
    },
    [getRoot],
  );

  /** Reveals the new page once the exit is over and the route has changed. */
  const settle = useCallback(
    (isInEffect: boolean) => {
      const nav = navigation.current;
      if (!nav?.isExitDone || committed.current.isPending) return;

      const hasArrived = nav.target
        ? nav.isPushed &&
          (nav.wasPending || isSamePath(committed.current.pathname, nav.info.to))
        : isSamePath(committed.current.pathname, getLocationPath());

      if (hasArrived) reveal(nav, isInEffect);
    },
    [getLocationPath, reveal],
  );

  const toHref = useCallback(
    ({ pathname: path, search, hash }: URL) =>
      `${basePath.current}${path}${search}${hash}`,
    [],
  );

  /**
   * Creates the target's history entry before the exit starts.
   *
   * Phones photograph a page when its history entry is left, and show that
   * photo under the finger during a swipe back. Leaving the entry after the exit
   * would photograph an empty page.
   *
   * Goes through the prototype because Next patches `history.pushState` to
   * change the route at once. Next fills the entry in when the route commits.
   * Until then its state is not one of Next's, so coming back to an abandoned
   * entry makes Next load that page from scratch.
   */
  const claimEntry = useCallback(
    (nav: Navigation) => {
      if (!nav.target || (nav.target.options.replace && !nav.hasEntry)) return;
      const write = nav.hasEntry
        ? History.prototype.replaceState
        : History.prototype.pushState;
      try {
        write.call(
          window.history,
          { isTransitioning: true },
          "",
          toHref(nav.target.url),
        );
        if (!nav.hasEntry) position.push();
        nav.hasEntry = true;
      } catch {
        // Safari limits how often this can be called. The router will push.
      }
    },
    [position, toHref],
  );

  const startCommitTimer = useCallback(
    (nav: Navigation) => {
      clearTimeout(nav.commitTimer);
      nav.commitTimer = setTimeout(() => {
        if (navigation.current !== nav) return;
        if (!nav.target) {
          reveal(nav, false);
          return;
        }
        // The router never got there. Let the browser do it.
        const href = toHref(nav.target.url);
        if (nav.hasEntry) window.location.reload();
        else if (nav.target.options.replace) window.location.replace(href);
        else window.location.assign(href);
      }, settings.current.maxCommitMs);
    },
    [reveal, toHref],
  );

  const push = useCallback(
    (nav: Navigation) => {
      if (!nav.target) return;
      const { href, options } = nav.target;

      nav.isPushed = true;
      nav.wasPending = false;
      committed.current.isPending = true;
      startCommitTimer(nav);
      if (!options.replace && !nav.hasEntry) position.push();
      startTransition(() => {
        // Scrolling now would move the outgoing page; `reveal` takes care of it.
        router[options.replace || nav.hasEntry ? "replace" : "push"](href, {
          scroll: false,
        });
      });
    },
    [position, router, startCommitTimer],
  );

  const leave = useCallback(
    async (nav: Navigation, withExit: boolean) => {
      navigation.current = nav;
      settings.current.onLeave?.(nav.info);

      let finished: Promise<unknown> | undefined;
      if (withExit) {
        const context = createTransitionContext(
          nav.info,
          nav.ghost?.root ?? getRoot(),
          nav.ghost?.copies,
        );
        for (const exit of exits.current) {
          try {
            nav.animations.push(exit(context));
          } catch (error) {
            // A broken animation must not break navigation.
            console.error("[next-transitions] exit animation failed", error);
          }
        }
        finished = whenFinished(nav.animations);
      }
      setPhase("leaving");

      if (finished) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          finished,
          new Promise((resolve) => {
            timer = setTimeout(resolve, settings.current.maxExitMs);
          }),
        ]);
        clearTimeout(timer);
      }

      if (navigation.current !== nav || nav.isExitDone) return;
      nav.isExitDone = true;
      if (nav.target && !nav.isPushed) push(nav);
      else settle(false);
    },
    [getRoot, push, settle],
  );

  const navigate = useCallback(
    (href: string, options: NavigateOptions = {}) => {
      const current = committed.current.pathname;
      const url = new URL(
        href,
        `${window.location.origin}${current}${window.location.search}`,
      );
      if (url.origin !== window.location.origin) {
        window.location.assign(url);
        return;
      }

      const target = { href, url, options };
      const active = navigation.current;

      if (active) {
        // Changed their mind mid-exit: same exit, new destination.
        const isWaitingToPush = active.target && !active.isPushed;
        active.target = target;
        active.info = {
          ...active.info,
          to: url.pathname,
          trigger: "link",
          direction: "forward",
          hasUAVisualTransition: false,
        };
        active.skipsEnter = false;
        if (isWaitingToPush || active.hasEntry) claimEntry(active);
        router.prefetch(href);
        if (!isWaitingToPush) push(active);
        return;
      }

      if (isSamePath(url.pathname, current)) {
        // Only the query or the hash changes, so no page leaves.
        router[options.replace ? "replace" : "push"](href, {
          scroll: options.scroll,
        });
        return;
      }

      // Load the next page during the exit rather than after it.
      router.prefetch(href);
      const nav: Navigation = {
        info: {
          from: current,
          to: url.pathname,
          trigger: "link",
          direction: "forward",
          hasUAVisualTransition: false,
        },
        target,
        isExitDone: false,
        skipsEnter: false,
        isPushed: false,
        hasEntry: false,
        wasPending: false,
        animations: [],
        ghost: null,
      };
      claimEntry(nav);
      void leave(nav, shouldAnimate());
    },
    [claimEntry, leave, push, router, shouldAnimate],
  );

  // Declared before the listeners below so they always read current values.
  // Runs on every commit, which is exactly when the route may have changed.
  useIsomorphicLayoutEffect(() => {
    settings.current = {
      root,
      browserExit,
      browserEnter,
      maxExitMs,
      maxCommitMs,
      respectReducedMotion,
      onLeave,
      onReveal,
    };
    const previous = committed.current.pathname;
    committed.current = { pathname, isPending };

    const nav = navigation.current;
    if (previous !== pathname) {
      // Without a transition, most likely `router.push`.
      if (!nav) position.push();
      position.sync();
    }
    if (nav) {
      if (isPending) nav.wasPending = true;
      settle(true);
    } else if (previous !== pathname) {
      lastEnter.current = {
        info: {
          from: previous,
          to: pathname,
          trigger: "router",
          direction: "forward",
          hasUAVisualTransition: false,
        },
        isSkipped: false,
      };
    }
  });

  // A layout effect, so everything is in place before the first click.
  useIsomorphicLayoutEffect(() => {
    const path = trimSlash(window.location.pathname);
    const route = trimSlash(committed.current.pathname);
    if (route === "/") basePath.current = path === "/" ? "" : path;
    else if (path.endsWith(route)) basePath.current = path.slice(0, -route.length);

    const onScroll = () => {
      scroll.current = { x: window.scrollX, y: window.scrollY };
    };

    const onPopState = (event: PopStateEvent) => {
      const from = committed.current.pathname;
      const to = getLocationPath();
      const direction = position.traverse(event);
      const hasUAVisualTransition = event.hasUAVisualTransition === true;
      const { browserExit: exitMode, browserEnter: enterMode } =
        settings.current;
      const step = { from, to, direction, hasUAVisualTransition };
      const active = navigation.current;

      if (active) {
        // Back/forward in the middle of a transition wins over its target.
        active.target = null;
        active.hasEntry = false;
        active.info = {
          ...active.info,
          to,
          trigger: "browser",
          direction,
          hasUAVisualTransition,
        };
        active.skipsEnter = !isAllowed(enterMode, step);
        // Without a copy there is nothing to cover the page being swapped.
        if (!active.ghost) active.isExitDone = true;
        startCommitTimer(active);
        settle(false);
        return;
      }

      if (isSamePath(from, to)) return;

      const withExit =
        shouldAnimate() && exits.current.size > 0 && isAllowed(exitMode, step);

      const page = getRoot();
      const nav: Navigation = {
        info: { ...step, trigger: "browser" },
        target: null,
        isExitDone: false,
        skipsEnter: !isAllowed(enterMode, step),
        isPushed: false,
        hasEntry: false,
        wasPending: false,
        animations: [],
        // The scroll position is the last one seen, not the current one: some
        // browsers restore the destination's before firing `popstate`.
        ghost:
          withExit && page !== document.body
            ? createGhost(page, scroll.current)
            : null,
      };
      startCommitTimer(nav);
      void leave(nav, nav.ghost !== null);
    };

    // Restored from the back/forward cache halfway through a transition.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && navigation.current) {
        reveal(navigation.current, false);
      }
    };

    onScroll();
    position.sync();
    window.addEventListener("scroll", onScroll, { passive: true });
    // Capture, to copy the page before Next's own listener replaces it.
    window.addEventListener("popstate", onPopState, { capture: true });
    window.addEventListener("pageshow", onPageShow);

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("popstate", onPopState, { capture: true });
      window.removeEventListener("pageshow", onPageShow);
      const nav = navigation.current;
      if (nav) {
        clearTimeout(nav.commitTimer);
        nav.ghost?.remove();
        navigation.current = null;
      }
    };
  }, [
    getLocationPath,
    getRoot,
    leave,
    position,
    reveal,
    settle,
    shouldAnimate,
    startCommitTimer,
  ]);

  useIsomorphicLayoutEffect(() => {
    document.documentElement.dataset.pageTransition = phase;
  }, [phase]);

  const registerExit = useCallback((callback: ExitCallback) => {
    exits.current.add(callback);
    return () => {
      exits.current.delete(callback);
    };
  }, []);

  const getEnter = useCallback(
    (enteredPath: string) => {
      const { info, isSkipped } = lastEnter.current;
      if (isSamePath(info.to, enteredPath)) {
        return { context: createTransitionContext(info, getRoot()), isSkipped };
      }
      // Child effects run before this component's, so a navigation that skipped
      // the transition has not been recorded yet.
      const unrecorded: TransitionInfo = {
        from: info.to,
        to: enteredPath,
        trigger: "router",
        direction: "forward",
        hasUAVisualTransition: false,
      };
      return {
        context: createTransitionContext(unrecorded, getRoot()),
        isSkipped: false,
      };
    },
    [getRoot],
  );

  const value = useMemo<ProviderValue>(
    () => ({ phase, navigate, registerExit, getEnter, shouldAnimate }),
    [phase, navigate, registerExit, getEnter, shouldAnimate],
  );

  return (
    <PageTransitionContext.Provider value={value}>
      {children}
    </PageTransitionContext.Provider>
  );
};
