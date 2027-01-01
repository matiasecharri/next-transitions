"use client";

import Link from "next/link";
import { useContext, type ComponentProps } from "react";

import { PageTransitionContext } from "./context.js";

export type TransitionLinkProps = Omit<ComponentProps<typeof Link>, "href" | "as"> & {
  /** Where the link goes. A string: the URL objects of `next/link` are not supported. */
  href: string;
};

/**
 * `next/link` that waits for the exit animation before changing the route. It
 * takes the same props, and outside a `TransitionProvider` it is a plain link.
 *
 * @example
 * ```tsx
 * <TransitionLink href="/about">About</TransitionLink>
 * ```
 *
 * Read more: [TransitionLink](https://next-transitions.neatika.com/docs#transition-link)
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
      // Not `onClick`, so Next still handles prefetching and leaves modified
      // clicks, new tabs and external URLs alone.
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
