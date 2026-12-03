// Playwright fallback for JS-rendered sites (CLAUDE.md §4.2 step 5): wait for network idle (≤15 s),
// open <details> and click up to 20 [aria-expanded=false] toggles, then read document.body.innerText.
import type { Browser } from "playwright";

export const RENDER_TIMEOUT_MS = 15_000;
export const MAX_EXPAND_CLICKS = 20;

export interface RenderedPage {
  url: string;
  html: string;
  text: string;
}

export type Renderer = (url: string) => Promise<RenderedPage>;

export class PlaywrightRenderer {
  private browser: Promise<Browser> | null = null;
  constructor(private userAgent: string) {}

  render: Renderer = async (url) => {
    this.browser ??= import("playwright").then((pw) => pw.chromium.launch());
    const context = await (await this.browser).newContext({ userAgent: this.userAgent });
    try {
      const page = await context.newPage();
      // Images, fonts and media aren't needed for text.
      await page.route("**/*", (route) =>
        ["image", "font", "media"].includes(route.request().resourceType()) ? route.abort() : route.continue(),
      );
      try {
        await page.goto(url, { waitUntil: "networkidle", timeout: RENDER_TIMEOUT_MS });
      } catch {
        // Network never went idle (analytics, long polling): use what has loaded.
      }
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => d.setAttribute("open", "")));
      const toggles = await page.locator('[aria-expanded="false"]').all();
      for (const t of toggles.slice(0, MAX_EXPAND_CLICKS)) {
        await t.click({ timeout: 1000 }).catch(() => {});
      }
      await page.waitForTimeout(500);
      return { url: page.url(), html: await page.content(), text: await page.evaluate(() => document.body?.innerText ?? "") };
    } finally {
      await context.close();
    }
  };

  async close(): Promise<void> {
    if (this.browser) await (await this.browser).close();
  }
}
