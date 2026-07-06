import { mkdir } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium, type Browser, type Page } from "playwright";
import type { PlatformConfig } from "../platforms.js";
import { getCredentials, hasCompleteCredentials } from "./credentials.js";

export type LoginOptions = {
  headless: boolean;
  authDir: string;
  timeoutMs: number;
  slowMoMs?: number;
  manualConfirmation: boolean;
};

export type LoginResult = {
  platformId: string;
  storageStatePath: string;
  finalUrl: string;
};

export async function loginToPlatform(
  platform: PlatformConfig,
  options: LoginOptions
): Promise<LoginResult> {
  await mkdir(options.authDir, { recursive: true });

  const browser = await chromium.launch({
    headless: options.headless,
    slowMo: options.slowMoMs
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      locale: "zh-CN"
    });
    const page = await context.newPage();

    await page.goto(platform.loginUrl, {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs
    });

    await tryCredentialLogin(page, platform, options.timeoutMs);

    if (options.manualConfirmation) {
      await waitForManualConfirmation(page, platform);
    } else {
      await waitForLoginSignal(page, platform, options.timeoutMs);
    }

    const storageStatePath = getStorageStatePath(options.authDir, platform.id);
    await context.storageState({ path: storageStatePath });

    return {
      platformId: platform.id,
      storageStatePath,
      finalUrl: page.url()
    };
  } finally {
    await closeBrowser(browser);
  }
}

async function tryCredentialLogin(
  page: Page,
  platform: PlatformConfig,
  timeoutMs: number
): Promise<void> {
  const credentials = getCredentials(platform);
  const selectors = platform.selectors;

  if (!selectors?.username || !selectors.password || !selectors.submit) {
    return;
  }

  if (!hasCompleteCredentials(credentials)) {
    throw new Error(
      `${platform.id} has login selectors configured, but ${platform.credentialEnvPrefix}_USERNAME or ${platform.credentialEnvPrefix}_PASSWORD is missing.`
    );
  }

  await page.locator(selectors.username).fill(credentials.username!, { timeout: timeoutMs });
  await page.locator(selectors.password).fill(credentials.password!, { timeout: timeoutMs });
  await page.locator(selectors.submit).click({ timeout: timeoutMs });
}

async function waitForLoginSignal(
  page: Page,
  platform: PlatformConfig,
  timeoutMs: number
): Promise<void> {
  if (platform.dashboardUrl) {
    await page.goto(platform.dashboardUrl, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs
    });
  }

  if (platform.loginSuccessUrl) {
    try {
      await page.waitForURL(platform.loginSuccessUrl, { timeout: timeoutMs });
    } catch (error) {
      throw new Error(
        `Timed out waiting for ${platform.id} login success. Try --headed --confirm-login for QR, SMS, captcha, or slider verification.`
      );
    }
  }

  await page.waitForLoadState("networkidle", { timeout: timeoutMs }).catch(() => undefined);
}

async function waitForManualConfirmation(page: Page, platform: PlatformConfig): Promise<void> {
  const rl = createInterface({ input, output });

  try {
    console.log(`Opened ${platform.name}: ${page.url()}`);
    console.log("Complete login in the browser window, then press Enter here to save the session.");
    await rl.question("");
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  } finally {
    rl.close();
  }
}

function getStorageStatePath(authDir: string, platformId: string): string {
  return path.join(authDir, `${platformId}.storage-state.json`);
}

async function closeBrowser(browser: Browser): Promise<void> {
  await browser.close().catch(() => undefined);
}
