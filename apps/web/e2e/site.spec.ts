import { test, expect, type Page } from "@playwright/test";

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test.describe("home page", () => {
  test("headline, measured claim, one main button, quieter link, tour link", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Deleted is not gone.");
    await expect(page.getByText("We deleted 20 facts from memory. Another agent could still read all 20.")).toBeVisible();
    await expect(page.getByText("Tested on Meko Cloud, 18 December 2026")).toBeVisible();
    await expect(page.getByRole("link", { name: "Try it yourself" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Use it on your datapack" })).toHaveAttribute("href", "/connect");
    await expect(page.getByRole("button", { name: /one-minute tour/ })).toBeVisible();
    await expect(page.getByText("New here?", { exact: true })).toHaveCount(0); // no tour banner
  });

  test("the picture plays once: search stays lit after Delete, then Unsay clears it; Replay restarts", async ({ page }) => {
    await page.goto("/");
    const fig = page.locator("figure");
    // The picture's timeline starts when the page hydrates: "Still found" shows from 1.3 to 4.8 s
    // after that. A slow first hydration in WebKit pushed it past a 4 s wait from page load twice
    // (TEST_REPORT runs 17 and 23), so the first wait allows for hydration. It must still be seen.
    await expect(fig.getByText("Still found")).toBeVisible({ timeout: 10_000 });
    await expect(fig.getByText("Taken back by Unsay")).toBeVisible({ timeout: 6000 });
    await fig.getByRole("button", { name: "Replay" }).click();
    await expect(fig.getByText("Taken back by Unsay")).toHaveCount(0);
    await expect(fig.getByText("Still found")).toBeVisible({ timeout: 4000 });
  });

  test("reduced motion shows the still picture, with no Replay", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto("/");
    const fig = page.locator("figure");
    await expect(fig.getByText("After Delete, Agent search still finds the sentence.", { exact: false })).toBeVisible();
    await expect(fig.getByText("Still found")).toBeVisible();
    await expect(fig.getByRole("button", { name: "Replay" })).toHaveCount(0);
    await ctx.close();
  });

  test("keyboard: Tab reaches Try it yourself, Enter starts step 1", async ({ page, browserName }) => {
    await page.goto("/");
    await expect(page.getByText("0 of 4 steps done")).toBeVisible({ timeout: 30000 }); // the demo has loaded
    if (browserName === "webkit") {
      // WebKit's Tab key skips links (Safari's default; this build does not tab to them with
      // Alt+Tab either). So here the link is focused directly, and only Enter is tested.
      await page.getByRole("link", { name: "Try it yourself" }).focus();
    } else {
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press("Tab");
        if ((await page.evaluate(() => document.activeElement?.textContent)) === "Try it yourself") break;
      }
    }
    await expect(page.getByRole("link", { name: "Try it yourself" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#step-1").getByText("The agent answers")).toBeVisible({ timeout: 30000 });
  });

  test("the tour opens from the small link and closes with Escape", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /one-minute tour/ }).click();
    const pop = page.locator(".driver-popover");
    await expect(pop).toBeVisible();
    await expect(pop).toContainText("Ask");
    await expect(page.locator(".driver-popover-next-btn")).toBeFocused(); // focus moves into the tour
    await page.waitForTimeout(400); // the popover finishes opening
    await page.keyboard.press("ArrowRight");
    await expect(pop).toContainText("Delete");
    await page.keyboard.press("Enter");
    await expect(pop).toContainText("Ask again");
    await page.keyboard.press("Escape");
    await expect(pop).toHaveCount(0);
  });
});

test("demo: four connected steps, leaked words marked, Checker result and a receipt that verifies", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("0 of 4 steps done")).toBeVisible({ timeout: 30000 }); // the demo has loaded
  await page.getByRole("link", { name: "Try it yourself" }).click();
  await expect(page.locator("#step-1 mark").first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("1 of 4 steps done")).toBeVisible();
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.locator("#step-2 mark").first()).toBeVisible();
  await page.getByRole("button", { name: "Unsay it" }).click();
  await expect(page.getByText("Checker:")).toBeVisible({ timeout: 120000 });
  await expect(page.locator("#step-3")).toContainText("Gone");
  await page.getByRole("button", { name: "Ask again" }).click();
  await expect(page.getByText("All four steps done.")).toBeVisible();
  await expect(page.locator("#step-4")).toContainText("The agent has nothing to say.");
  await expect(page.locator("#step-4 mark")).toHaveCount(0);
  await page.getByRole("link", { name: "See the receipt" }).click();
  await page.getByRole("button", { name: "Verify this receipt" }).click();
  await expect(page.getByText(/^Verified in your browser/)).toBeVisible();
});

test("datapack page: email, Disconnect, clickable rows with what each needs", async ({ page }) => {
  await page.goto("/connect");
  await page.getByText("Use an API key instead").click();
  await expect(page.getByText("Settings > API Keys", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "Meko's guide to API keys" })).toHaveAttribute("href", "https://docs.mekodata.ai/use-meko/api-keys/");
  await page.getByLabel("Meko API key").fill("fake");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("owner@example.test")).toBeVisible();
  const def = page.getByRole("link", { name: /meko_default_datapack/ });
  await expect(def).toContainText("Can't be fully fixed");
  await expect(page.getByRole("link", { name: /studio-notes/ })).toContainText("Quick fix");
  await expect(page.getByRole("link", { name: /support-desk/ })).toContainText("Quick fix, or a move");
  await expect(def).toHaveAttribute("href", /^\/scan\?dp=/);
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByRole("link", { name: "Sign in with Meko" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("owner@example.test")).toHaveCount(0);
});

test.describe("phone width (360 px)", () => {
  test.use({ viewport: { width: 360, height: 780 } });
  for (const path of ["/", "/connect", "/why", "/verify"]) {
    test(`no sideways scrolling on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await noSideScroll(page);
    });
  }
});

test("security: a cross-site POST is refused, and another visitor cannot read a run", async ({ page, request }) => {
  const cross = await request.post("/api/demo/start", { headers: { origin: "https://evil.example" } });
  expect(cross.status()).toBe(403);
  await page.goto("/");
  const run = await page.evaluate(async () => (await (await fetch("/api/demo/start", { method: "POST" })).json()) as { id: string });
  const other = await request.get(`/api/demo/${run.id}/poll`);
  expect(other.status()).toBe(404);
});
