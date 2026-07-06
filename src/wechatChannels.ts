import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

export type WechatChannelsQuality = "auto" | "h265" | "h264" | "default";

export type WechatChannelsResolveOptions = {
  url: string;
  yuanbaoCookie?: string;
  timeoutMs: number;
  quality: WechatChannelsQuality;
};

export type WechatChannelsDownloadOptions = WechatChannelsResolveOptions & {
  output: string;
};

export type WechatChannelsVideoInfo = {
  shareUrl: string;
  exportId?: string;
  author?: string;
  description?: string;
  coverUrl?: string;
  selectedQuality: Exclude<WechatChannelsQuality, "auto">;
  videoUrl: string;
};

type ParseResponse = {
  code: number;
  msg?: string;
  data?: {
    wx_export_id?: string;
    cover_url?: string;
    author?: string;
    desc?: string;
    playable_url?: string;
  };
};

type FeedResponse = {
  errCode?: number;
  errMsg?: string;
  data?: {
    authorInfo?: {
      nickname?: string;
      headImgUrl?: string;
      authIconUrl?: string;
    };
    feedInfo?: {
      videoUrl?: string;
      originVideoUrl?: string;
      description?: string;
      coverUrl?: string;
      h264VideoInfo?: {
        videoUrl?: string;
      };
      h265VideoInfo?: {
        videoUrl?: string;
      };
    };
  };
};

type VideoCandidate = {
  quality: Exclude<WechatChannelsQuality, "auto">;
  url?: string;
};

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export async function resolveWechatChannelsVideo(
  options: WechatChannelsResolveOptions
): Promise<WechatChannelsVideoInfo> {
  if (isDirectVideoUrl(options.url)) {
    return {
      shareUrl: options.url,
      selectedQuality: "default",
      videoUrl: options.url
    };
  }

  if (!options.yuanbaoCookie) {
    throw new Error(
      "CREATORFLOW_YUANBAO_COOKIE is required for WeChat Channels share URL parsing. You can also pass --cookie."
    );
  }

  const parseResult = await parseShareUrl(options.url, options.yuanbaoCookie, options.timeoutMs);
  const playableUrl = parseResult.data?.playable_url;
  const parsedPlayableUrl = playableUrl ? new URL(playableUrl) : undefined;
  const generalToken = parsedPlayableUrl?.searchParams.get("token") ?? "";
  const exportId =
    parsedPlayableUrl?.searchParams.get("eid") ?? parseResult.data?.wx_export_id ?? "";

  if (!generalToken || !exportId) {
    throw new Error("Failed to extract token/eid from Yuanbao parse result.");
  }

  const feed = await getFeedInfo(exportId, generalToken, options.timeoutMs);
  if (feed.errCode && feed.errCode !== 0) {
    throw new Error(`WeChat Channels feed API failed: ${feed.errMsg ?? `errCode ${feed.errCode}`}`);
  }

  const feedInfo = feed.data?.feedInfo;
  const candidate = selectVideoCandidate(
    [
      { quality: "h265", url: feedInfo?.h265VideoInfo?.videoUrl },
      { quality: "h264", url: feedInfo?.h264VideoInfo?.videoUrl },
      { quality: "default", url: feedInfo?.originVideoUrl ?? feedInfo?.videoUrl }
    ],
    options.quality
  );

  if (!candidate?.url) {
    throw new Error("No downloadable video URL was returned for this share URL.");
  }

  return {
    shareUrl: options.url,
    exportId,
    author: feed.data?.authorInfo?.nickname ?? parseResult.data?.author,
    description: feedInfo?.description ?? parseResult.data?.desc,
    coverUrl: feedInfo?.coverUrl ?? parseResult.data?.cover_url,
    selectedQuality: candidate.quality,
    videoUrl: candidate.url
  };
}

export async function downloadWechatChannelsVideo(
  options: WechatChannelsDownloadOptions
): Promise<{ info: WechatChannelsVideoInfo; filePath: string }> {
  const info = await resolveWechatChannelsVideo(options);
  const filePath = await resolveOutputPath(options.output, info);

  await mkdir(path.dirname(filePath), { recursive: true });
  await downloadFile(info.videoUrl, filePath, options.timeoutMs);

  return { info, filePath };
}

async function parseShareUrl(
  shareUrl: string,
  cookie: string,
  timeoutMs: number
): Promise<ParseResponse> {
  const response = await fetchJson<ParseResponse>(
    "https://yuanbao.tencent.com/api/weixin/get_parse_result",
    {
      method: "POST",
      headers: {
        accept: "application/json, text/plain, */*",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
        "content-type": "application/json",
        cookie,
        origin: "https://yuanbao.tencent.com",
        referer: "https://yuanbao.tencent.com/",
        "user-agent": USER_AGENT,
        "x-language": "zh-CN",
        "x-platform": "mac",
        "x-requested-with": "XMLHttpRequest",
        "x-source": "web",
        "x-web-third-source": "main"
      },
      body: JSON.stringify({
        type: "video_channel_url",
        url: shareUrl,
        scene: 1
      })
    },
    timeoutMs
  );

  if (response.code !== 0 || !response.data) {
    throw new Error(`Yuanbao parse API failed: ${response.msg ?? `code ${response.code}`}`);
  }

  return response;
}

async function getFeedInfo(
  exportId: string,
  generalToken: string,
  timeoutMs: number
): Promise<FeedResponse> {
  const rid = generateRid();
  const apiUrl = new URL("https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info");
  apiUrl.searchParams.set("_rid", rid);
  apiUrl.searchParams.set("_pageUrl", "https://channels.weixin.qq.com/finder-preview/pages/feed");

  const referer = new URL("https://channels.weixin.qq.com/finder-preview/pages/feed");
  referer.searchParams.set("entry_card_type", "48");
  referer.searchParams.set("comment_scene", "39");
  referer.searchParams.set("appid", "0");
  referer.searchParams.set("token", generalToken);
  referer.searchParams.set("entry_scene", "0");
  referer.searchParams.set("eid", exportId);

  return fetchJson<FeedResponse>(
    apiUrl.toString(),
    {
      method: "POST",
      headers: {
        accept: "application/json, text/plain, */*",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
        "content-type": "application/json",
        origin: "https://channels.weixin.qq.com",
        referer: referer.toString(),
        "user-agent": USER_AGENT
      },
      body: JSON.stringify({
        baseReq: {
          generalToken
        },
        exportId
      })
    },
    timeoutMs
  );
}

async function fetchJson<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const bodyText = await response.text();

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}: ${bodyText.slice(0, 200)}`);
  }

  try {
    return JSON.parse(bodyText) as T;
  } catch (error) {
    throw new Error(`Invalid JSON from ${new URL(url).hostname}: ${bodyText.slice(0, 200)}`);
  }
}

async function downloadFile(url: string, filePath: string, timeoutMs: number): Promise<void> {
  const response = await fetch(url, {
    headers: {
      referer: "https://channels.weixin.qq.com/",
      "user-agent": USER_AGENT
    },
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok || !response.body) {
    throw new Error(`Video download failed: HTTP ${response.status}`);
  }

  await pipeline(
    Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>),
    createWriteStream(filePath)
  );
}

async function resolveOutputPath(output: string, info: WechatChannelsVideoInfo): Promise<string> {
  if (await isDirectoryLike(output)) {
    return path.join(output, `${buildDefaultFilename(info)}.mp4`);
  }

  const ext = path.extname(output);
  return ext ? output : `${output}.mp4`;
}

async function isDirectoryLike(output: string): Promise<boolean> {
  if (output.endsWith("/") || output.endsWith(path.sep)) {
    return true;
  }

  try {
    return (await stat(output)).isDirectory();
  } catch {
    return path.extname(output) === "";
  }
}

function buildDefaultFilename(info: WechatChannelsVideoInfo): string {
  const chunks = [
    info.author,
    info.description,
    info.selectedQuality,
    new Date().toISOString().replace(/[:.]/g, "-")
  ].filter(Boolean);

  return sanitizeFilename(chunks.join("_")).slice(0, 120) || "wechat-channels-video";
}

function sanitizeFilename(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
}

function selectVideoCandidate(
  candidates: VideoCandidate[],
  quality: WechatChannelsQuality
): VideoCandidate | undefined {
  if (quality !== "auto") {
    return candidates.find((candidate) => candidate.quality === quality && candidate.url);
  }

  return candidates.find((candidate) => candidate.url);
}

function isDirectVideoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /(\.mp4|\.m4v|\.mov)(\?|$)/i.test(url.pathname) || url.hostname.includes("finder.video.qq.com");
  } catch {
    return false;
  }
}

function generateRid(): string {
  const timestampHex = Math.floor(Date.now() / 1000).toString(16);
  const randomHex = Array.from({ length: 8 }, () =>
    Math.floor(Math.random() * 16).toString(16)
  ).join("");

  return `${timestampHex}-${randomHex}`;
}
