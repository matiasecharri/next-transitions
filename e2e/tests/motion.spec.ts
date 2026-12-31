import { expect, test, type Page } from "@playwright/test";

interface Frame {
  name: string;
  copy: boolean;
  opacity: number;
  y: number;
}

const open = async (page: Page) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // The fixture has no favicon, which Chrome reports.
    if (message.type() === "error" && !message.location().url.endsWith("/favicon.ico")) {
      errors.push(`${message.text()} ${message.location().url}`);
    }
  });
  await page.goto("/base/motion");
  await settled(page, "first");
  await page.evaluate(() => {
    const frames: Frame[] = [];
    (window as unknown as { frames: Frame[] }).frames = frames;
    const sample = () => {
      for (const box of document.querySelectorAll("[data-box]")) {
        const style = getComputedStyle(box);
        // Whatever hides the page counts too, such as the wait for the enter.
        const isHidden = !box.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        });
        frames.push({
          name: box.closest("[data-screen]")!.getAttribute("data-screen")!,
          copy: Boolean(box.closest("[data-transition-ghost]")),
          opacity: isHidden ? 0 : Number(style.opacity),
          y: style.transform === "none" ? 0 : new DOMMatrix(style.transform).f,
        });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  return errors;
};
const settled = async (page: Page, name: string) => {
  const box = page.locator(`body > main > [data-screen="${name}"] [data-box]`);
  await expect(box).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-page-transition", "idle");
  await expect(page.locator("[data-transition-ghost]")).toHaveCount(0);
  await expect(box).toHaveCSS("opacity", "1");
  await expect(box).toHaveCSS("transform", "none");
};
const framesOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);
const click = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).click();

/** The old page fades out to the end, and only then does the new one fade in. */
const expectTransition = (frames: Frame[], from: string, to: string, copy: boolean) => {
  const shown = frames.filter((frame) => frame.opacity > 0.02);
  const start = shown.findIndex((frame) => frame.name === to);
  expect(start).toBeGreaterThan(0);

  const exit = shown.slice(0, start);
  expect(new Set(exit.map((frame) => frame.name))).toEqual(new Set([from]));
  const last = exit.at(-1)!;
  expect(last.copy).toBe(copy);
  expect(last.opacity).toBeLessThan(0.35);
  expect(last.y).toBeLessThan(-25);
  expect(exit.filter((f) => f.opacity > 0.05 && f.opacity < 0.95).length).toBeGreaterThan(3);

  const enter = shown.slice(start);
  expect(new Set(enter.map((frame) => frame.name))).toEqual(new Set([to]));
  expect(enter[0].opacity).toBeLessThan(0.65);
  expect(enter[0].y).toBeGreaterThan(10);
  expect(enter.at(-1)).toMatchObject({ opacity: 1, y: 0 });
};

test("Motion plays the exit and the enter of a link", async ({ page }) => {
  const errors = await open(page);
  await click(page, "to next");
  await settled(page, "next");
  expectTransition(await framesOf(page), "first", "next", false);
  expect(errors).toEqual([]);
});

test("Motion plays on back and forward", async ({ page }) => {
  const errors = await open(page);
  await click(page, "to next");
  await settled(page, "next");

  await page.evaluate(() => {
    (window as unknown as { frames: Frame[] }).frames.length = 0;
    window.history.back();
  });
  await settled(page, "first");
  expectTransition(await framesOf(page), "next", "first", true);

  await page.evaluate(() => {
    (window as unknown as { frames: Frame[] }).frames.length = 0;
    window.history.forward();
  });
  await settled(page, "next");
  expectTransition(await framesOf(page), "first", "next", true);
  expect(errors).toEqual([]);
});

test("Motion recovers when it is interrupted", async ({ page }) => {
  const errors = await open(page);
  // Back halfway through the exit, and a link halfway through the enter.
  await page.evaluate(async () => {
    const link = (text: string) =>
      [...document.querySelectorAll("body > main a")].find(
        (a) => a.textContent === text,
      ) as HTMLAnchorElement;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    link("to next").click();
    await wait(150);
    window.history.back();
  });
  await settled(page, "first");

  await click(page, "to next");
  await expect(page.locator('body > main > [data-screen="next"]')).toBeVisible();
  await page.waitForTimeout(100);
  await page.evaluate(() => window.history.back());
  await settled(page, "first");
  expect(new URL(page.url()).pathname).toBe("/base/motion");
  expect(errors).toEqual([]);
});
