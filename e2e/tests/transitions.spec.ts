import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, path = "/base") => {
  await page.goto(path);
  await expect.poll(() => logOf(page)).toHaveLength(1);
};
const logOf = (page: Page) => page.evaluate(() => window.log ?? []);
const screen = (page: Page, name: string) =>
  page.locator(`body > main > [data-screen="${name}"]`);
const ghost = (page: Page) => page.locator("[data-transition-ghost]");
const settled = async (page: Page, name: string) => {
  await expect(screen(page, name)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-page-transition", "idle");
  await expect(ghost(page)).toHaveCount(0);
};
const click = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).click();
const back = (page: Page) => page.evaluate(() => window.history.back());
const forward = (page: Page) => page.evaluate(() => window.history.forward());
const scrollTo = async (page: Page, y: number) => {
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await page.waitForTimeout(100);
};

/** Records, on every frame, what a person would see of each page. */
const record = (page: Page) =>
  page.evaluate(() => {
    const frames: string[] = [];
    (window as unknown as { frames: string[] }).frames = frames;
    const sample = () => {
      for (const box of document.querySelectorAll("[data-box]")) {
        let opacity = 1;
        for (let el: Element | null = box; el; el = el.parentElement) {
          opacity *= Number(getComputedStyle(el).opacity);
        }
        const name = box.closest("[data-screen]")!.getAttribute("data-screen");
        if (opacity > 0.5) frames.push(name!);
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
/** The recorded pages with repeats collapsed, e.g. `["home", "b"]`. */
const seen = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { frames: string[] }).frames.filter(
      (name, index, all) => name !== all[index - 1],
    ),
  );

test("a link plays the exit, then the route, then the enter", async ({ page }) => {
  await open(page);
  await record(page);
  // Timed inside the page, so a busy machine cannot make the check late.
  const midExit = await page.evaluate(async () => {
    [...document.querySelectorAll("a")].find((a) => a.textContent === "to b")!.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const current = document.querySelector("body > main > [data-screen]");
    return [window.location.pathname, current?.getAttribute("data-screen")];
  });
  expect(midExit).toEqual(["/base/b", "home"]);

  await settled(page, "b");
  expect(new URL(page.url()).pathname).toBe("/base/b");
  expect(await logOf(page)).toEqual([
    "enter home from=null load",
    "leave />/b link",
    "exit home link live",
    "reveal />/b link",
    "enter b from=/ link",
  ]);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.waitForTimeout(400);
  expect(await seen(page)).toEqual(["home", "b"]);
});

test("back and forward play the exit on a copy", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await page.waitForTimeout(400);
  await record(page);

  await back(page);
  await page.waitForTimeout(150);
  await expect(ghost(page).locator('[data-screen="b"]')).toBeAttached();
  await settled(page, "home");
  await page.waitForTimeout(400);
  expect(await seen(page)).toEqual(["b", "home"]);

  await forward(page);
  await settled(page, "b");
  expect((await logOf(page)).slice(5)).toEqual([
    "leave /b>/ browser",
    "exit b browser copy",
    "reveal /b>/ browser",
    "enter home from=/b browser",
    "leave />/b browser",
    "exit home browser copy",
    "reveal />/b browser",
    "enter b from=/ browser",
  ]);
});

test("the copy matches what was on screen", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await page.locator("[data-input]").fill("typed");
  await scrollTo(page, 900);

  const measure = (scope: string) =>
    page.evaluate((selector) => {
      const root = document.querySelector(selector)!;
      const top = (s: string) => root.querySelector(s)!.getBoundingClientRect().top;
      const spin = root.querySelector("[data-spin]")!;
      const canvas = root.querySelector("canvas")!;
      return {
        sticky: top("[data-sticky]"),
        box: top("[data-box]"),
        anchor: top("#anchor"),
        spin: parseFloat(getComputedStyle(spin).marginLeft),
        pixel: [...canvas.getContext("2d")!.getImageData(5, 5, 1, 1).data],
        input: root.querySelector("input")!.value,
      };
    }, scope);

  const before = await measure("main");
  await back(page);
  await ghost(page).waitFor({ state: "attached" });
  const copy = await measure("[data-transition-ghost]");

  expect(copy).toMatchObject({
    sticky: before.sticky,
    box: before.box,
    anchor: before.anchor,
    pixel: [255, 0, 0, 255],
    input: "typed",
  });
  // The CSS animation carries on instead of starting over.
  expect(copy.spin).toBeGreaterThan(before.spin - 0.1);
  expect(copy.spin).toBeLessThan(before.spin + 10);
  await settled(page, "home");
});

test("back restores the scroll position", async ({ page }) => {
  await open(page);
  await scrollTo(page, 1000);
  await page.evaluate(() =>
    [...document.querySelectorAll("a")].find((a) => a.textContent === "to b")!.click(),
  );
  await settled(page, "b");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await back(page);
  await settled(page, "home");
  expect(await page.evaluate(() => window.scrollY)).toBe(1000);
});

test("the exit on back can be turned off", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await page.evaluate(() => window.setModes({ browserExit: "never" }));
  await back(page);
  await settled(page, "home");
  expect((await logOf(page)).slice(5)).toEqual([
    "leave /b>/ browser",
    "reveal /b>/ browser",
    "enter home from=/b browser",
  ]);
});

test("the exit on back can be decided per navigation", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await page.evaluate(() =>
    window.setModes({ browserExit: ({ to }) => to !== "/" }),
  );
  await back(page);
  await settled(page, "home");
  await forward(page);
  await settled(page, "b");
  const log = await logOf(page);
  expect(log).not.toContain("exit b browser copy");
  expect(log).toContain("exit home browser copy");
});

/** Makes back/forward report itself as a swipe the browser animated. */
const simulateSwipes = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(PopStateEvent.prototype, "hasUAVisualTransition", {
      get: () => true,
    }),
  );

/** The lowest opacity and furthest offset the page had on any frame. */
const watchEnter = (page: Page, name: string) =>
  page.evaluate(
    (screenName) =>
      new Promise<{ opacity: number; offset: number }>((resolve) => {
        const worst = { opacity: 1, offset: 0 };
        const sample = () => {
          const root = document.querySelector(`body > main > [data-screen="${screenName}"]`);
          if (!root) return;
          const box = getComputedStyle(root.querySelector("[data-box]")!);
          const title = getComputedStyle(root.querySelector("h1")!);
          const y = title.transform === "none" ? 0 : new DOMMatrix(title.transform).f;
          worst.opacity = Math.min(worst.opacity, Number(box.opacity));
          worst.offset = Math.max(worst.offset, y);
        };
        const loop = () => {
          sample();
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
        setTimeout(() => resolve(worst), 900);
        window.history.back();
      }),
    name,
  );

test("a swipe the browser animated is left alone", async ({ page }) => {
  await simulateSwipes(page);
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  expect(await watchEnter(page, "home")).toEqual({ opacity: 1, offset: 0 });
  await settled(page, "home");
  expect(await logOf(page)).not.toContain("exit b browser copy");

  // Links still animate afterwards.
  await click(page, "to b");
  await settled(page, "b");
  expect((await logOf(page)).slice(-3)).toEqual([
    "exit home link live",
    "reveal />/b link",
    "enter b from=/ link",
  ]);
});

test("animating after a swipe can be forced", async ({ page }) => {
  await simulateSwipes(page);
  await open(page);
  await page.evaluate(() =>
    window.setModes({ browserExit: "always", browserEnter: "always" }),
  );
  await click(page, "to b");
  await settled(page, "b");
  const { opacity, offset } = await watchEnter(page, "home");
  expect(opacity).toBeLessThan(0.5);
  expect(offset).toBeGreaterThan(20);
  expect(await logOf(page)).toContain("exit b browser copy");
});

test("the enter on back can be turned off", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.setModes({ browserEnter: "never" }));
  await click(page, "to b");
  await settled(page, "b");
  expect(await watchEnter(page, "home")).toEqual({ opacity: 1, offset: 0 });
  expect(await logOf(page)).toContain("exit b browser copy");
});

test("next/link skips the exit but still enters", async ({ page }) => {
  await open(page);
  await click(page, "plain b");
  await settled(page, "b");
  expect((await logOf(page)).slice(1)).toEqual(["enter b from=/ router"]);
});

test("a slow page is waited for", async ({ page }) => {
  await open(page);
  await record(page);
  await click(page, "to slow");
  await settled(page, "slow");
  await page.waitForTimeout(400);
  expect(await seen(page)).toEqual(["home", "slow"]);
});

test("a page that was not prefetched is asked for once", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === "/base/slow" && searchParams.has("_rsc")) requests.push(request.url());
  });
  await open(page, "/base/cold");
  // Long enough for the link to be prefetched, if it was going to be.
  await page.waitForTimeout(500);
  expect(requests).toEqual([]);

  await click(page, "to slow");
  await settled(page, "slow");
  expect(requests).toHaveLength(1);
});

test("a page with loading.tsx enters once it streams in", async ({ page }) => {
  await open(page);
  await click(page, "to loads");
  await expect(page.locator("main [data-loading]")).toBeVisible();
  await settled(page, "loads");
  expect((await logOf(page)).at(-1)).toBe("enter loads from=/ link");
});

test("a redirect settles on the final page", async ({ page }) => {
  await open(page);
  await click(page, "to redirect");
  await settled(page, "b");
  expect(new URL(page.url()).pathname).toBe("/base/b");
  expect((await logOf(page)).filter((entry) => entry.startsWith("enter b"))).toHaveLength(1);
});

test("hash links land on their target", async ({ page }) => {
  await open(page);
  await click(page, "to anchor");
  await settled(page, "b");
  expect(
    Math.abs(await page.evaluate(() => document.querySelector("main #anchor")!.getBoundingClientRect().top)),
  ).toBeLessThan(2);
});

test("query changes do not play a transition", async ({ page }) => {
  await open(page);
  await click(page, "to query");
  await expect(page).toHaveURL(/\/base\/?\?q=1$/);
  await back(page);
  await expect(page).not.toHaveURL(/q=1/);
  expect(await logOf(page)).toHaveLength(1);
});

test("replace does not add a history entry", async ({ page }) => {
  await open(page);
  const length = await page.evaluate(() => window.history.length);
  await click(page, "replace b");
  await settled(page, "b");
  expect(await page.evaluate(() => window.history.length)).toBe(length);
});

test("the last link clicked during an exit wins", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await click(page, "to slow");
  await settled(page, "slow");
  expect((await logOf(page)).filter((e) => e.startsWith("exit"))).toHaveLength(1);
  // The first link leaves nothing behind in the history.
  await back(page);
  await settled(page, "home");
});

test("back during a link exit cancels the link", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await click(page, "to slow");
  await page.waitForTimeout(100);
  await back(page);
  await settled(page, "b");
  await page.waitForTimeout(1500);
  await settled(page, "b");
  expect(new URL(page.url()).pathname).toBe("/base/b");
  await expect(screen(page, "b").locator("[data-box]")).toHaveCSS("opacity", "1");

  // The abandoned entry still leads to its own page.
  await forward(page);
  await settled(page, "slow");
  await back(page);
  await settled(page, "b");
});

test("back while the next page loads cancels the link", async ({ page }) => {
  await open(page);
  await click(page, "to slow");
  await page.waitForTimeout(700);
  await back(page);
  await settled(page, "home");
  await page.waitForTimeout(1500);
  await settled(page, "home");
  expect(new URL(page.url()).pathname).toBe("/base");
});

test("the history entry is left while the page is still whole", async ({ page }) => {
  await page.addInitScript(() => {
    const { pushState } = History.prototype;
    History.prototype.pushState = function (...args) {
      const box = document.querySelector("body > main [data-box]")!;
      const exits = window.log.filter((entry) => entry.startsWith("exit")).length;
      window.log.push(`push opacity=${getComputedStyle(box).opacity} exits=${exits}`);
      pushState.apply(this, args);
    };
  });
  await open(page);
  await page.waitForTimeout(400);
  const length = await page.evaluate(() => window.history.length);
  await click(page, "to b");
  await settled(page, "b");
  expect((await logOf(page)).filter((entry) => entry.startsWith("push"))).toEqual([
    "push opacity=1 exits=0",
  ]);
  expect(await page.evaluate(() => window.history.length)).toBe(length + 1);
  // Next has taken the entry over.
  expect(await page.evaluate(() => window.history.state.__NA)).toBe(true);

  await page.reload();
  await settled(page, "b");
  await back(page);
  await settled(page, "home");
});

test("back and forward in quick succession", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await click(page, "to slow");
  await settled(page, "slow");

  await back(page);
  await page.waitForTimeout(100);
  await back(page);
  await settled(page, "home");

  await forward(page);
  await page.waitForTimeout(100);
  await back(page);
  await settled(page, "home");
  await click(page, "to b");
  await settled(page, "b");
});

test("an exit on something that stays mounted is undone", async ({ page }) => {
  await open(page);
  const styles = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-header] span")].map((el) => {
        const { opacity, transform } = getComputedStyle(el);
        return [opacity, transform];
      }),
    );
  await click(page, "to b");
  await page.waitForTimeout(200);
  expect(await styles()).not.toEqual([["1", "none"], ["1", "none"]]);
  await settled(page, "b");
  expect(await styles()).toEqual([["1", "none"], ["1", "none"]]);
});

test("reduced motion navigates without animating", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/base");
  await click(page, "to b");
  await settled(page, "b");
  await back(page);
  await settled(page, "home");
  expect((await logOf(page)).filter((e) => /^(exit|enter)/.test(e))).toEqual([]);
});

for (const broken of ["onLeave", "onReveal", "enter", "cleanup", "revert"] as const) {
  test(`an error in ${broken} does not break the site`, async ({ page }) => {
    await open(page);
    await page.evaluate((name) => {
      window.broken = name;
    }, broken);
    await click(page, "to b");
    await settled(page, "b");
    await back(page);
    await settled(page, "home");
    await click(page, "to b");
    await settled(page, "b");
  });
}

test("a hash that is not valid does not break the site", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.navigate("/b#50%"));
  await settled(page, "b");
  await click(page, "to home");
  await settled(page, "home");
});

test("navigate() does not run code", async ({ page }) => {
  await open(page);
  const outcomes = await page.evaluate(async () => {
    const page = new Blob(["<script>document.title='hacked'</script>"], { type: "text/html" });
    const urls = [
      "javascript:document.title='hacked'",
      " JAVA\nscript:document.title='hacked'",
      URL.createObjectURL(page),
    ];
    const results: string[] = [];
    for (const url of urls) {
      try {
        window.navigate(url);
        results.push("accepted");
      } catch {
        results.push("blocked");
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return [...results, document.title];
  });
  expect(outcomes).toEqual(["blocked", "blocked", "blocked", ""]);
  await click(page, "to b");
  await settled(page, "b");
});

test("next/link during an exit wins", async ({ page }) => {
  await open(page);
  await click(page, "to slow");
  await page.waitForTimeout(100);
  await click(page, "plain b");
  await settled(page, "b");
  // Long enough for the first link to come back, if it was not dropped.
  await page.waitForTimeout(2000);
  await settled(page, "b");
  expect(new URL(page.url()).pathname).toBe("/base/b");
  expect((await logOf(page)).slice(-2)).toEqual([
    "reveal />/b router",
    "enter b from=/ router",
  ]);
  await click(page, "to home");
  await settled(page, "home");
  await back(page);
  await settled(page, "b");
});

test("next/link while the next page loads wins", async ({ page }) => {
  await open(page);
  await click(page, "to slow");
  await page.waitForTimeout(700);
  await click(page, "plain b");
  await settled(page, "b");
  await page.waitForTimeout(2000);
  await settled(page, "b");
  expect(new URL(page.url()).pathname).toBe("/base/b");
});

/** Clicks inside the page, so that the times between them are exact. */
const clickAt = (page: Page, steps: [wait: number, link: string][]) =>
  page.evaluate(async (list) => {
    for (const [wait, name] of list) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (name.startsWith("push ")) {
        window.router.push(name.slice("push ".length));
        continue;
      }
      const links = [...document.querySelectorAll<HTMLElement>("main a")];
      links.find((link) => link.textContent === name)!.click();
    }
  }, steps);

// The exit takes 400 ms, and the slow page 1200 ms.
const LAST_CLICKS: [name: string, steps: [number, string][], url: string, page: string][] = [
  ["a link after a slow next/link", [[0, "plain slow"], [1000, "to b"]], "/b", "b"],
  ["a link after a slow router.push", [[0, "push /slow"], [1000, "to b"]], "/b", "b"],
  ["a link right after next/link", [[0, "plain b"], [5, "to slow"]], "/slow", "slow"],
  ["next/link to a slow page", [[0, "to b"], [100, "plain slow"]], "/slow", "slow"],
  ["router.push to a slow page", [[0, "to b"], [100, "push /slow"]], "/slow", "slow"],
  ["router.push to a fast page", [[0, "to slow"], [100, "push /b"]], "/b", "b"],
  ["next/link to the same page", [[0, "to b"], [100, "plain home"]], "/", "home"],
  ["next/link to the same page, over a slow one", [[0, "to slow"], [100, "plain home"]], "/", "home"],
  ["next/link to another query", [[0, "to b"], [100, "plain query"]], "/?q=2", "home"],
  ["router.push to another query", [[0, "to b"], [100, "push /?q=3"]], "/?q=3", "home"],
  ["next/link after the same link twice", [[0, "to slow"], [500, "to slow"], [150, "plain b"]], "/b", "b"],
  ["router.push after the same link twice", [[0, "to slow"], [500, "to slow"], [150, "push /b"]], "/b", "b"],
];
for (const [name, steps, url, last] of LAST_CLICKS) {
  test(`the last click wins: ${name}`, async ({ page }) => {
    await open(page);
    await clickAt(page, steps);
    // Longer than the slow page, for the first link to come back if it was not dropped.
    await page.waitForTimeout(2200);
    await settled(page, last);
    const path = await page.evaluate(() => {
      const { pathname, search } = window.location;
      return (pathname.replace("/base", "") || "/") + search;
    });
    expect(path).toBe(url);
    const entries = await logOf(page);
    const count = (what: string) => entries.filter((entry) => entry.startsWith(what)).length;
    expect(count("reveal")).toBe(count("leave"));
    // Not left hidden by the exit.
    await expect(page.locator("[data-header] span").first()).toHaveCSS("opacity", "1");
    // And the site still works.
    await clickAt(page, [[0, "to loads"]]);
    await settled(page, "loads");
  });
}

test("an error in complete() does not break the site", async ({ page }) => {
  await open(page);
  await click(page, "to b");
  await settled(page, "b");
  await page.evaluate(() => {
    window.setModes({ browserEnter: "never" });
    window.broken = "complete";
  });
  await back(page);
  await settled(page, "home");
});

for (const mode of ["browserExit", "browserEnter"] as const) {
  test(`an error in ${mode} does not break the site`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await open(page);
    await click(page, "to b");
    await settled(page, "b");
    await page.evaluate((name) => {
      window.setModes({
        [name]: () => {
          throw new Error(`broken ${name}`);
        },
      });
    }, mode);
    await back(page);
    await settled(page, "home");
    expect(errors).toEqual([]);
    expect(await logOf(page)).toContain("reveal /b>/ browser");
  });
}

// As the links of Next 15 do.
test("says that it is leaving, also inside a transition of React", async ({ page }) => {
  await open(page);
  const phase = await page.evaluate(async () => {
    window.navigateInTransition("/b");
    await new Promise((resolve) => setTimeout(resolve, 200));
    return document.documentElement.dataset.pageTransition;
  });
  expect(phase).toBe("leaving");
  await settled(page, "b");
});

test("the next page loads during the exit", async ({ page }) => {
  await open(page);
  await page.waitForTimeout(500);
  const duration = await page.evaluate(async () => {
    const start = performance.now();
    window.navigate("/slow");
    while (!document.querySelector('[data-screen="slow"]')) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return performance.now() - start;
  });
  // The page takes 1200 ms, and the exit 400 ms.
  expect(duration).toBeLessThan(1500);
});

// Next 15 would show the slow page under the address of the other one, if it
// asked the server for it after the exit.
test("a late answer does not replace the page of the last click", async ({ page }) => {
  await page.route("**/*_rsc*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    await route.continue().catch(() => {});
  });
  await open(page);
  await page.waitForTimeout(600);
  await clickAt(page, [[0, "to slow"], [430, "to b"]]);
  await page.waitForTimeout(2500);
  await settled(page, "b");
  expect(new URL(page.url()).pathname).toBe("/base/b");
});

test("the exit plays when the provider leaves with its page", async ({ page }) => {
  await open(page, "/base/nested");
  // Loaded before, so that the exit is the only thing to wait for.
  await page.waitForTimeout(500);
  const duration = await page.evaluate(async () => {
    const start = performance.now();
    [...document.querySelectorAll("a")].find((a) => a.textContent === "to b")!.click();
    while (!document.querySelector('[data-screen="b"]')) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return performance.now() - start;
  });
  expect(duration).toBeGreaterThan(390);
  await settled(page, "b");
  await clickAt(page, [[0, "to home"]]);
  await settled(page, "home");
});

test("a root that matches nothing is reported", async ({ page }) => {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text());
  });
  await open(page);
  await page.evaluate(() => window.setModes({ root: "#nothing" }));
  await click(page, "to b");
  await settled(page, "b");
  expect(warnings).toEqual([]);
  await back(page);
  await settled(page, "home");
  expect(warnings).toEqual([expect.stringContaining('root="#nothing"')]);
});

// Older browsers do not have the Navigation API, and take another path.
for (const hasApi of [true, false]) {
  test.describe(hasApi ? "direction" : "direction without the Navigation API", () => {
    const directions = async (page: Page) => {
      const entries = await page.evaluate(() => window.directions);
      await page.evaluate(() => (window.directions = []));
      return entries;
    };

    test.beforeEach(async ({ page }) => {
      if (hasApi) return;
      await page.addInitScript(() => {
        Object.defineProperty(window, "navigation", { value: undefined });
      });
    });

    test("tells back from forward", async ({ page }) => {
      await open(page);
      expect(await directions(page)).toEqual(["enter home forward"]);
      await click(page, "to b");
      await settled(page, "b");
      expect(await directions(page)).toEqual(["exit home forward", "enter b forward"]);
      // Home again, so that the page in the middle has the same one on each side.
      await click(page, "to home");
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b forward", "enter home forward"]);

      await back(page);
      await settled(page, "b");
      expect(await directions(page)).toEqual(["exit home back", "enter b back"]);
      await forward(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b forward", "enter home forward"]);
      await back(page);
      await settled(page, "b");
      await directions(page);
      await back(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b back", "enter home back"]);
    });

    test("is right after next/link, and after a reload", async ({ page }) => {
      await open(page);
      await click(page, "plain b");
      await settled(page, "b");
      await page.waitForTimeout(100);
      await directions(page);
      await back(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b back", "enter home back"]);

      await page.reload();
      await expect.poll(() => logOf(page)).toHaveLength(1);
      await directions(page);
      await forward(page);
      await settled(page, "b");
      const after = await directions(page);
      // Some browsers load the page again here instead of keeping it.
      expect(after.at(-1)).toBe("enter b forward");
    });

    test("is right after only the query changed", async ({ page }) => {
      await open(page);
      await click(page, "to query");
      await expect.poll(() => new URL(page.url()).search).toBe("?q=1");
      await click(page, "to b");
      await settled(page, "b");
      await directions(page);
      await back(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b back", "enter home back"]);
      await forward(page);
      await settled(page, "b");
      expect(await directions(page)).toEqual(["exit home forward", "enter b forward"]);
    });

    test("is right after the entry was replaced", async ({ page }) => {
      await open(page);
      await click(page, "to b");
      await settled(page, "b");
      await page.evaluate(() => window.router.replace("/b?tab=2"));
      await expect.poll(() => new URL(page.url()).search).toBe("?tab=2");
      await directions(page);
      await back(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b back", "enter home back"]);
      await forward(page);
      await settled(page, "b");
      expect(await directions(page)).toEqual(["exit home forward", "enter b forward"]);
      await back(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b back", "enter home back"]);
    });

    test("is right after next/link during the exit of back", async ({ page }) => {
      await open(page);
      await click(page, "to b");
      await settled(page, "b");
      await click(page, "to slow");
      await settled(page, "slow");
      await page.evaluate(async () => {
        window.history.back();
        await new Promise((resolve) => setTimeout(resolve, 100));
        window.router.push("/");
      });
      await page.waitForTimeout(1000);
      await settled(page, "home");
      await directions(page);
      await back(page);
      await settled(page, "b");
      expect(await directions(page)).toEqual(["exit home back", "enter b back"]);
      await forward(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b forward", "enter home forward"]);
    });

    test("is back when a link is abandoned halfway", async ({ page }) => {
      await open(page);
      await directions(page);
      await page.evaluate(async () => {
        [...document.querySelectorAll("a")].find((a) => a.textContent === "to b")!.click();
        await new Promise((resolve) => setTimeout(resolve, 100));
        window.history.back();
      });
      await expect.poll(() => logOf(page)).toHaveLength(5);
      expect(await directions(page)).toEqual(["exit home forward", "enter home back"]);
    });

    test("reaches the function that decides", async ({ page }) => {
      await open(page);
      await page.evaluate(() =>
        window.setModes({ browserExit: ({ direction }) => direction === "back" }),
      );
      await click(page, "to b");
      await settled(page, "b");
      await directions(page);
      await back(page);
      await settled(page, "home");
      expect(await directions(page)).toEqual(["exit b back", "enter home back"]);
      await forward(page);
      await settled(page, "b");
      expect(await directions(page)).toEqual(["enter b forward"]);
    });
  });
}
