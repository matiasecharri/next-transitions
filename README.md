# @neatika/next-transitions

[![A page folds into an origami crane and leaves. Let the page leave first.](https://raw.githubusercontent.com/matiasecharri/next-transitions/main/.github/cover.gif)](https://next-transitions.neatika.com)

https://www.npmjs.com/package/@neatika/next-transitions

Page transitions for the Next.js App Router. Exit and enter animations, even with
the browser's back and forward buttons.

The old page animates out, the route changes, the new page animates in.

- Any animation library: GSAP, Motion, or the browser's own `element.animate()`
- About 5 kB gzipped, no dependencies besides Next (15.3+) and React (19+)
- On back/forward, the exit and the enter are each optional

```sh
npm install @neatika/next-transitions
# or
pnpm add @neatika/next-transitions
# or
bun add @neatika/next-transitions
```

## Setup

Wrap the page in a layout. `root` is the element that holds it, `main` by default.

```tsx
// app/layout.tsx
import { TransitionProvider } from "@neatika/next-transitions";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TransitionProvider>
          <main>{children}</main>
        </TransitionProvider>
      </body>
    </html>
  );
}
```

Link with `TransitionLink`. It takes the same props as `next/link`, with `href`
as a string. A plain `next/link` still works: it skips the exit and plays the enter.

```tsx
<TransitionLink href="/about">About</TransitionLink>
```

## Animate a page

```tsx
"use client";

import gsap from "gsap";
import { usePageEnter, usePageExit } from "@neatika/next-transitions";
import { useRef } from "react";

export const Title = ({ children }: { children: React.ReactNode }) => {
  const ref = useRef<HTMLHeadingElement>(null);

  usePageExit(({ resolve }) =>
    gsap.to(resolve(ref), { y: 80, opacity: 0, duration: 0.4, overwrite: true }),
  );

  usePageEnter(() =>
    gsap.fromTo(ref.current, { y: 80, opacity: 0 }, { y: 0, opacity: 1 }),
  );

  return <h1 ref={ref}>{children}</h1>;
};
```

Use the hooks in as many components as you like. All exits run in parallel, and
the route waits for every animation they **return**: a GSAP tween or timeline, a
Web Animation, a promise, or an array of them.

**In an exit, reach elements through the context, not through `ref.current`.** On
back/forward the exit plays on a copy of the page, and these point to it:

| | |
| --- | --- |
| `resolve(ref)` | The on-screen version of an element |
| `visible(selector)` | Matching elements that are on screen now. Best for staggers |
| `root` | The page element, to query yourself |
| `from`, `to` | Pathnames |
| `direction` | `back` when the visitor went back in the browser, `forward` the rest of the time. Use it to go back in reverse |
| `hasUAVisualTransition` | The browser already animated this navigation (swipe back) |
| `trigger` | `link`, `browser` (back/forward), `router` (`next/link`, `router.push`) or `load` |

Enter callbacks receive the same context, and may return a cleanup function
instead of animations.

### Avoid a flash on first load

The server's HTML paints before any script runs, so the hidden start state of the
first enter has to be in CSS:

```css
@media (scripting: enabled) and (prefers-reduced-motion: no-preference) {
  h1 {
    opacity: 0;
  }
}
```

With GSAP, use `fromTo`, since `from` would read the hidden state as the end state.

If an enter callback throws, the page still changes, but whatever this CSS hid stays
hidden.

## Back and forward

```tsx
<TransitionProvider browserExit="never" browserEnter="auto">
```

Both props take the same values:

| | |
| --- | --- |
| `"auto"` (default) | Plays, unless the browser already animated the navigation, as phones do for the swipe-back gesture |
| `"always"` | Always plays |
| `"never"` | Without an exit the page changes at once. Without an enter it appears in its final state |
| `({ from, to, direction, hasUAVisualTransition }) => boolean` | You decide |

To skip an enter, its animations are created and moved to their last frame, so
remember to return them. An enter that returns a cleanup function has to check
`hasUAVisualTransition` in its context instead.

## Provider props

| Prop | Default | |
| --- | --- | --- |
| `root` | `"main"` | Selector of the element that holds the page |
| `browserExit`, `browserEnter` | `"auto"` | See above |
| `maxExitMs` | `1500` | An exit longer than this is cut short |
| `maxCommitMs` | `10000` | If the next page takes longer, falls back to a full page load |
| `respectReducedMotion` | `true` | No animations under `prefers-reduced-motion` |
| `onLeave(info)` | | The exit is about to start |
| `onReveal(info)` | | The next page is in place, before its enter |

Functions cannot be passed from a server component, so to use a function prop put
the provider in a `"use client"` file. With Lenis, for example:

```tsx
<TransitionProvider
  onLeave={() => lenis.stop()}
  onReveal={() => {
    lenis.resize();
    lenis.start();
  }}
>
```

`usePageTransition()` returns `{ phase, navigate }`. `navigate(href, { replace,
scroll })` starts a transition from code, and `phase` is `"idle"` or `"leaving"`,
also available in CSS as `html[data-page-transition="leaving"]`.

## How it works

- **Links:** the URL changes at once, the exit plays on the real page while the next
  one loads, and only then does the route change. The URL goes first because
  phones photograph the page at that moment, to show it during a swipe back.
- **Back/forward:** the browser changes the URL before telling the page, so there
  is nothing to hold. A frozen copy of the page is placed exactly on top, the exit
  plays on it, and the real page is swapped underneath.

## Good to know

- Exit animations are undone when the next page appears, so an exit on something
  that stays mounted, like a header, never leaves it stuck.
- The copy keeps scroll, sticky elements, running CSS animations, form values, 2D
  canvases and the current video frame. WebGL canvases come out blank unless
  created with `preserveDrawingBuffer: true`. Iframes and shadow DOM are not copied.
- The copy goes next to the page element, so keep global styles that depend on
  the route out of `usePathname()`. Change them in `onReveal`.
- Pressing back during a link's exit cancels it and brings the page back.
- With several clicks in a row, the last one wins, with `next/link` and `router.push` too.
- During an exit the address is already the next page's, so give `router.push` a full
  path: `/products?q=3`, not `?q=3`.
- Going back to a different site, or closing the tab, cannot be animated.
- Changing only the query or the hash does not play a transition.
- A `startTransition` of your own, started during a link's exit, waits for the exit too.

## Development

```sh
npm install
npm test   # builds the library, then runs the browser tests in Chrome, Edge and mobile Chrome
```

The tests are in `e2e`, and use the Chrome and Edge that you have installed. For Firefox
and Safari (WebKit), run `npx playwright install firefox webkit` once in `e2e`, then set
`ALL_BROWSERS=1`.

## Credits

Created by [Matías Echarri](https://github.com/matiasecharri), with
[Lucio Jaime](https://github.com/luciojaimedev) and
[Diana Vodopivec](https://github.com/dianavodopivec) as collaborators, at
[Neatika](https://neatika.com).
