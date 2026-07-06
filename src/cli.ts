import "dotenv/config";
import { Command } from "commander";
import { loginToPlatform } from "./auth/login.js";
import { getPlatformConfig, getPlatformIds, platformConfigs } from "./platforms.js";
import {
  downloadWechatChannelsVideo,
  resolveWechatChannelsVideo,
  type WechatChannelsQuality
} from "./wechatChannels.js";

const program = new Command();

program
  .name("creatorflow")
  .description("CreatorFlow automation toolkit")
  .version("0.1.0");

program
  .command("platforms")
  .description("List supported platform ids")
  .action(() => {
    for (const platform of platformConfigs) {
      console.log(`${platform.id}\t${platform.name}`);
    }
  });

program
  .command("login")
  .description("Open a Playwright browser session and persist login state for a platform")
  .requiredOption("-p, --platform <id>", `Platform id: ${getPlatformIds().join(", ")}`)
  .option("--headless", "Run browser in headless mode")
  .option("--headed", "Run browser with a visible window for QR/SMS/manual verification")
  .option("--confirm-login", "Wait for Enter before saving browser state")
  .option("--no-confirm-login", "Do not wait for Enter before saving browser state")
  .option("--auth-dir <path>", "Directory for Playwright storageState files", process.env.CREATORFLOW_AUTH_DIR ?? ".auth")
  .option("--timeout <ms>", "Navigation and login timeout in milliseconds", "120000")
  .option("--slow-mo <ms>", "Delay Playwright actions for debugging", "0")
  .action(async (options: {
    platform: string;
    headless?: boolean;
    headed?: boolean;
    confirmLogin?: boolean;
    authDir: string;
    timeout: string;
    slowMo: string;
  }) => {
    const platform = getPlatformConfig(options.platform);

    if (!platform) {
      throw new Error(`Unsupported platform "${options.platform}". Available: ${getPlatformIds().join(", ")}`);
    }

    const headless = resolveHeadlessMode(options.headless, options.headed);
    const result = await loginToPlatform(platform, {
      headless,
      authDir: options.authDir,
      timeoutMs: Number.parseInt(options.timeout, 10),
      slowMoMs: Number.parseInt(options.slowMo, 10),
      manualConfirmation: resolveManualConfirmation(headless, options.confirmLogin)
    });

    console.log(`Logged in to ${platform.name}`);
    console.log(`Final URL: ${result.finalUrl}`);
    console.log(`Storage state: ${result.storageStatePath}`);
  });

program
  .command("wechat-channels")
  .description("Resolve and download a WeChat Channels video from a share URL")
  .requiredOption("-u, --url <url>", "WeChat Channels share URL, for example https://weixin.qq.com/sph/...")
  .option("-o, --output <path>", "Output file or directory", "downloads")
  .option("--cookie <cookie>", "Yuanbao web cookie; falls back to CREATORFLOW_YUANBAO_COOKIE")
  .option("--quality <quality>", "Video quality: auto, h265, h264, default", "auto")
  .option("--resolve-only", "Only resolve metadata and the playable URL, without downloading")
  .option("--timeout <ms>", "HTTP timeout in milliseconds", "300000")
  .action(async (options: {
    url: string;
    output: string;
    cookie?: string;
    quality: string;
    resolveOnly?: boolean;
    timeout: string;
  }) => {
    const quality = parseWechatChannelsQuality(options.quality);
    const timeoutMs = Number.parseInt(options.timeout, 10);
    const yuanbaoCookie = options.cookie ?? process.env.CREATORFLOW_YUANBAO_COOKIE;

    if (options.resolveOnly) {
      const info = await resolveWechatChannelsVideo({
        url: options.url,
        yuanbaoCookie,
        timeoutMs,
        quality
      });

      console.log(JSON.stringify(info, null, 2));
      return;
    }

    const result = await downloadWechatChannelsVideo({
      url: options.url,
      yuanbaoCookie,
      timeoutMs,
      quality,
      output: options.output
    });

    console.log(`Downloaded WeChat Channels video`);
    console.log(`Author: ${result.info.author ?? "unknown"}`);
    console.log(`Quality: ${result.info.selectedQuality}`);
    console.log(`File: ${result.filePath}`);
  });

program.parseAsync().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});

function resolveHeadlessMode(headless?: boolean, headed?: boolean): boolean {
  if (headed) {
    return false;
  }

  if (headless) {
    return true;
  }

  return process.env.CREATORFLOW_HEADLESS === "true";
}

function resolveManualConfirmation(headless: boolean, confirmLogin?: boolean): boolean {
  if (confirmLogin !== undefined) {
    return confirmLogin;
  }

  return !headless;
}

function parseWechatChannelsQuality(value: string): WechatChannelsQuality {
  if (value === "auto" || value === "h265" || value === "h264" || value === "default") {
    return value;
  }

  throw new Error("Invalid --quality. Available: auto, h265, h264, default");
}
