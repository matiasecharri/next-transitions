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

import {
  attempt,
  dispose,
  prefersReducedMotion,
  whenFinished,
} from "./animations.js";
import { PageTransitionContext, type ProviderValue } from "./context.js";
import { createGhost, type Ghost } from "./ghost.js";
import { createHistoryPosition, getEntryId } from "./history.js";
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
  /** Has to include the element that `root` matches. */
  children: ReactNode;
  /**
   * Selector of the element that wraps the page.
   *
   * @defaultValue `"main"`
   */
  root?: string;
  /**
   * Whether browser back/forward plays the exit animation. `auto` skips it when
   * the browser already animated the navigation, as phones do for swipe back.
   *
   * Read more: [Back and forward](https://next-transitions.neatika.com/docs#back-and-forward)
   *
   * @defaultValue `"auto"`
   */
  browserExit?: BrowserAnimation;
  /**
   * Whether browser back/forward plays the enter animation. `auto` skips it when
   * the browser already animated the navigation, as phones do for swipe back.
   *
   * Read more: [Back and forward](https://next-transitions.neatika.com/docs#back-and-forward)
   *
   * @defaultValue `"auto"`
   */
  browserEnter?: BrowserAnimation;
  /**
   * Longest an exit may hold the navigation back, in ms.
   *
   * @defaultValue `1500`
   */
  maxExitMs?: number;
  /**
   * Longest to wait for the next page before falling back to a full load, in ms.
   *
   * @defaultValue `10000`
   */
  maxCommitMs?: number;
  /**
   * Skip every animation for users who ask for reduced motion.
   *
   * @defaultValue `true`
   */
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
  /** The route cannot change until this is resolved. See `push`. */
  hold: Promise<void> | null;
  release: () => void;
  /** Where the history was, to notice an entry that is not of this navigation. */
  entryId?: string | number;
  /** The address of the page that is left. */
  leftHref: string;
  /** The history entry of the target exists already. See `claimEntry`. */
  hasEntry: boolean;
  /** React has acknowledged the push, so "not pending" now means "committed". */
  wasPending: boolean;
  animations: AnimationResult[];
  ghost: Ghost | null;
  commitTimer?: ReturnType<typeof setTimeout>;
}

/** Every navigation goes forward, except back in the browser. */
const forwardInfo = (
  from: string | null,
  to: string,
  trigger: TransitionInfo["trigger"],
): TransitionInfo => ({
  from,
  to,
  trigger,
  direction: "forward",
  hasUAVisualTransition: false,
});

/** Whether the page that is left is still playing its exit. */
const isHeld = (nav: Navigation) => nav.hold !== null && !nav.isExitDone;

const createHold = () => {
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { hold, release };
};

const trimSlash = (path: string) => path.replace(/\/+$/, "") || "/";
const isAllowed = (mode: BrowserAnimation, navigation: BrowserNavigation) =>
  typeof mode === "function"
    ? Boolean(attempt("browserExit or browserEnter", () => mode(navigation)))
    : mode === "always" ||
      (mode === "auto" && !navigation.hasUAVisualTransition);

/** The router of Next blocks the first. The second would open as a page of the site. */
const BLOCKED_PROTOCOLS = ["javascript:", "blob:"];

const isNext15 = () =>
  (window as { next?: { version?: string } }).next?.version?.startsWith("15.");

/** Links whose address depends on the current one. */
const RELATIVE_LINKS = 'a[href^="?"], a[href^="#"]';
const isSamePath = (a: string, b: string) => trimSlash(a) === trimSlash(b);

const findAnchor = (hash: string) => {
  const id = hash.slice(1);
  if (!id) return null;
  try {
    return document.getElementById(decodeURIComponent(id));
  } catch {
    // Not a valid encoding, such as `#50%`.
    return document.getElementById(id);
  }
};

// link          new URL -> exit on the live page -> route changes -> reveal
// back/forward  exit on a frozen copy, page swaps underneath -> reveal

/**
 * Keeps the outgoing page on screen until its exit animation has finished.
 * Mount it in a layout, around the element that `root` matches.
 *
 * @example
 * ```tsx
 * <TransitionProvider>
 *   <main>{children}</main>
 * </TransitionProvider>
 * ```
 *
 * Read more: [TransitionProvider](https://next-transitions.neatika.com/docs#transition-provider)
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
    info: forwardInfo(null, pathname, "load"),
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
      nav.release();
      clearTimeout(nav.commitTimer);

      // Redirects can land somewhere other than the address asked for.
      nav.info = { ...nav.info, to: committed.current.pathname };
      lastEnter.current = { info: nav.info, isSkipped: nav.skipsEnter };

      nav.animations.forEach(dispose);
      nav.ghost?.remove();

      const page = getRoot();
      // Back/forward is left to the browser, which restores the old position.
      if (nav.target && nav.target.options.scroll !== false) {
        const anchor = findAnchor(nav.target.url.hash);
        if (anchor) anchor.scrollIntoView({ behavior: "instant" });
        else window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }
      scroll.current = { x: window.scrollX, y: window.scrollY };

      // The clicked link is gone, which drops focus back to the document start.
      // With `cacheComponents` it is only hidden, and loses the focus later.
      const focused = document.activeElement;
      const isFocusLost =
        focused === document.body || focused?.getClientRects().length === 0;
      if (isFocusLost && page !== document.body) {
        if (!page.hasAttribute("tabindex")) {
          page.tabIndex = -1;
          page.style.outline = "none";
        }
        page.focus({ preventScroll: true });
      }

      attempt("onReveal", () => settings.current.onReveal?.(nav.info));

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
      if (!nav.target) return;
      if (nav.target.options.replace && !nav.hasEntry) {
        nav.entryId = getEntryId();
        return;
      }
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
        nav.entryId = getEntryId();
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

  /**
   * Tells the router where to go, during the exit. React does not show the
   * result of any transition until `hold` is resolved, so the route waits.
   *
   * The router only finishes the last navigation it was asked for, and this way
   * it knows about all of them: a `next/link` or `router.push` in the middle of
   * the exit replaces this one, and this one replaces those from before.
   */
  const push = useCallback(
    (nav: Navigation) => {
      if (!nav.target) return;
      const { target } = nav;
      const { href, options } = target;

      nav.isPushed = true;
      // If it is pending from before, React does not acknowledge it again.
      nav.wasPending = nav.wasPending && committed.current.isPending;
      committed.current.isPending = true;
      if (!isHeld(nav)) startCommitTimer(nav);
      if (!options.replace && !nav.hasEntry) {
        position.push();
        nav.entryId = undefined;
      }
      const method = options.replace || nav.hasEntry ? "replace" : "push";
      const go = () =>
        startTransition(async () => {
          // Scrolling now would move the outgoing page; `reveal` takes care of it.
          router[method](href, { scroll: false });
          await nav.hold;
        });
      if (!isHeld(nav) || !isNext15()) {
        go();
        return;
      }

      // Next 15 goes with the part of the page that it prefetched, and would load
      // the rest after the exit. The full prefetch starts a moment later.
      router.prefetch(href);
      setTimeout(() => {
        if (navigation.current === nav && nav.target === target) go();
      });
    },
    [position, router, startCommitTimer],
  );

  const leave = useCallback(
    async (nav: Navigation, withExit: boolean) => {
      navigation.current = nav;
      attempt("onLeave", () => settings.current.onLeave?.(nav.info));

      let finished: Promise<unknown> | undefined;
      if (withExit) {
        const context = createTransitionContext(
          nav.info,
          nav.ghost?.root ?? getRoot(),
          nav.ghost?.copies,
        );
        for (const exit of exits.current) {
          nav.animations.push(attempt("exit animation", () => exit(context)));
        }
        finished = whenFinished(nav.animations);
      }
      // Later, because the links of Next 15 call this inside a transition of
      // their own, and that one waits for the exit.
      queueMicrotask(() => {
        if (navigation.current === nav) setPhase("leaving");
      });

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
      nav.release();
      if (nav.target) startCommitTimer(nav);
      settle(false);
    },
    [getRoot, settle, startCommitTimer],
  );

  const navigate = useCallback(
    (href: string, options: NavigateOptions = {}) => {
      const current = committed.current.pathname;
      const url = new URL(
        href,
        `${window.location.origin}${current}${window.location.search}`,
      );
      if (BLOCKED_PROTOCOLS.includes(url.protocol)) {
        throw new Error(`[next-transitions] navigate() blocked a ${url.protocol} URL`);
      }
      if (url.origin !== window.location.origin) {
        window.location.assign(url);
        return;
      }

      const target = { href, url, options };
      const active = navigation.current;

      if (active) {
        // Changed their mind mid-exit: same exit, new destination.
        active.target = target;
        active.info = forwardInfo(active.info.from, url.pathname, "link");
        active.skipsEnter = false;
        if (isHeld(active) || active.hasEntry) claimEntry(active);
        push(active);
        return;
      }

      if (isSamePath(url.pathname, current)) {
        // Only the query or the hash changes, so no page leaves.
        router[options.replace ? "replace" : "push"](href, {
          scroll: options.scroll,
        });
        return;
      }

      const nav: Navigation = {
        ...createHold(),
        info: forwardInfo(current, url.pathname, "link"),
        target,
        isExitDone: false,
        skipsEnter: false,
        isPushed: false,
        hasEntry: false,
        wasPending: false,
        leftHref: window.location.href,
        animations: [],
        ghost: null,
      };
      claimEntry(nav);
      void leave(nav, shouldAnimate());
      push(nav);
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
    const hasChanged = previous !== pathname;
    // Not asked for here: a `next/link` or `router.push`, on its own or in the
    // middle of a transition, which then ends in that page.
    const isFromRouter = nav
      ? (nav.entryId !== undefined && nav.entryId !== getEntryId()) ||
        (!nav.target && hasChanged && !isSamePath(pathname, nav.info.to))
      : hasChanged;
    if (isFromRouter) position.push();
    if (hasChanged || isFromRouter) position.sync();

    if (nav) {
      if (isFromRouter) {
        nav.target = null;
        nav.hasEntry = false;
        nav.entryId = getEntryId();
        nav.skipsEnter = false;
        nav.info = forwardInfo(nav.info.from, pathname, "router");
      }
      if (isPending) nav.wasPending = true;
      settle(true);
    } else if (hasChanged) {
      lastEnter.current = {
        info: forwardInfo(previous, pathname, "router"),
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

    // The address is already the next page's, but the links on screen are of the
    // page that is left. Next resolves them during the click, so meanwhile the
    // address goes back.
    const onRelativeClick = (event: MouseEvent) => {
      const nav = navigation.current;
      if (!nav?.target || !nav.hasEntry) return;
      if (!(event.target as Element).closest?.(RELATIVE_LINKS)) return;
      if (event.eventPhase === Event.BUBBLING_PHASE) {
        claimEntry(nav);
        return;
      }
      const { state } = window.history;
      try {
        History.prototype.replaceState.call(window.history, state, "", nav.leftHref);
      } catch {
        // Safari limits how often this can be called.
      }
    };

    const onPopState = (event: PopStateEvent) => {
      const from = committed.current.pathname;
      const to = getLocationPath();
      const active = navigation.current;
      if (!active && isSamePath(from, to)) {
        position.sync();
        return;
      }

      const direction = position.traverse(event);
      const hasUAVisualTransition = event.hasUAVisualTransition === true;
      const { browserExit: exitMode, browserEnter: enterMode } =
        settings.current;
      const step = { from, to, direction, hasUAVisualTransition };

      if (active) {
        // Back/forward in the middle of a transition wins over its target.
        active.target = null;
        active.hasEntry = false;
        active.entryId = getEntryId();
        active.info = { ...step, from: active.info.from, trigger: "browser" };
        active.skipsEnter = !isAllowed(enterMode, step);
        // Without a copy there is nothing to cover the page being swapped.
        if (!active.ghost) active.isExitDone = true;
        active.release();
        startCommitTimer(active);
        settle(false);
        return;
      }

      const withExit =
        shouldAnimate() && exits.current.size > 0 && isAllowed(exitMode, step);

      const page = getRoot();
      if (withExit && page === document.body) {
        console.warn(
          `[next-transitions] root="${settings.current.root}" matches nothing inside <body>, so back and forward play no exit.`,
        );
      }
      const nav: Navigation = {
        info: { ...step, trigger: "browser" },
        // The browser went already, so there is nothing to hold.
        hold: null,
        release: () => {},
        entryId: getEntryId(),
        leftHref: "",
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
    // Before and after the listeners of React.
    window.addEventListener("click", onRelativeClick, { capture: true });
    window.addEventListener("click", onRelativeClick);
    // Capture, to copy the page before Next's own listener replaces it.
    window.addEventListener("popstate", onPopState, { capture: true });
    window.addEventListener("pageshow", onPageShow);

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("click", onRelativeClick, { capture: true });
      window.removeEventListener("click", onRelativeClick);
      window.removeEventListener("popstate", onPopState, { capture: true });
      window.removeEventListener("pageshow", onPageShow);
      const nav = navigation.current;
      if (nav) {
        nav.release();
        clearTimeout(nav.commitTimer);
        nav.ghost?.remove();
        navigation.current = null;
        // Of the document, so it would outlive this provider.
        document.documentElement.dataset.pageTransition = "idle";
      }
    };
  }, [
    claimEntry,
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
      const unrecorded = forwardInfo(info.to, enteredPath, "router");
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
