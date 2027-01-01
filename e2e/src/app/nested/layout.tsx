import { TransitionProvider } from "@neatika/next-transitions";

/** A provider that goes away with the page. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <TransitionProvider root="#nested">
      <div id="nested">{children}</div>
    </TransitionProvider>
  );
}
