"use client";

import Link from "next/link";
import { useContext, type ComponentProps } from "react";

import { PageTransitionContext } from "./context.js";

export type TransitionLinkProps = Omit<ComponentProps<typeof Link>, "href" | "as"> & {
  href: string;
};

/**
 * `next/link` that waits for the exit animation before changing the route.
 *
 * Hooks into `onNavigate` rather than `onClick`, so Next still handles
 * prefetching and leaves modified clicks, new tabs and external URLs alone.
 * Outside a `TransitionProvider` it is a plain link.
 */
export const TransitionLink = ({
  href,
  onNavigate,
  replace,
  scroll,
  ...props
}: TransitionLinkProps) => {
  const transition = useContext(PageTransitionContext);

  return (
    <Link
      {...props}
      href={href}
      replace={replace}
      scroll={scroll}
      onNavigate={(event) => {
        // Next's event does not expose whether it was prevented.
        let isPrevented = false;

        onNavigate?.({
          preventDefault: () => {
            isPrevented = true;
            event.preventDefault();
          },
        });

        if (isPrevented || !transition) return;

        event.preventDefault();
        transition.navigate(href, { replace, scroll });
      }}
    />
  );
};
