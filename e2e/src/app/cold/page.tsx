"use client";

import { TransitionLink, usePageEnter } from "@neatika/next-transitions";

import { log } from "@/Providers";

/** Nothing here prefetches the slow page. */
export default function Page() {
  usePageEnter(() => log("enter cold"));

  return (
    <TransitionLink href="/slow" prefetch={false}>
      to slow
    </TransitionLink>
  );
}
