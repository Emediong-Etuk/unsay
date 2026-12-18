// Screenshots of the home page and the datapack page at 360 px and 1440 px, against a
// fake-mode server. One browser, one page at a time. Usage: node scripts/e2e/screenshots.mjs [base]
import { chromium } from "@playwright/test";
const base = process.argv[2] ?? "http://localhost:3001";
const out = "evidence/design";
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [360, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 360 ? 780 : 900 }, reducedMotion: "no-preference" });
    const page = await ctx.newPage();
    await page.goto(base + "/");
    await page.waitForTimeout(2600); // after Delete: two struck, Agent search still lit
    await page.locator("figure").screenshot({ path: `${out}/picture-after-delete-${width}.png` });
    await page.waitForTimeout(2900); // the picture plays once (about 5 s)
    await page.screenshot({ path: `${out}/home-${width}.png` });
    await page.screenshot({ path: `${out}/home-${width}-full.png`, fullPage: true });
    // The demo after all four steps (fake Meko).
    await page.getByRole("link", { name: "Try it yourself" }).click();
    await page.getByRole("button", { name: "Ask", exact: true }).click({ timeout: 30000 });
    await page.getByRole("button", { name: "Unsay it" }).click({ timeout: 30000 });
    await page.getByRole("button", { name: "Ask again" }).click({ timeout: 120000 });
    await page.getByText("All four steps done.").waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await page.locator("#demo").screenshot({ path: `${out}/demo-done-${width}.png` });
    // Datapack page: connect with the fake server's key.
    await page.goto(base + "/connect");
    await page.getByText("Use an API key instead").click();
    await page.getByLabel("Meko API key").fill("fake");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page.getByText("Pick a datapack").waitFor();
    await page.screenshot({ path: `${out}/datapacks-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "Disconnect" }).click();
    await ctx.close();
  }
  const rm = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const p2 = await rm.newPage();
  await p2.goto(base + "/");
  await p2.waitForTimeout(800);
  await p2.screenshot({ path: `${out}/home-1440-reduced-motion.png` });
  await rm.close();
} finally {
  await browser.close();
}
console.log("saved to", out);
