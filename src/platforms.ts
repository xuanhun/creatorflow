export type LoginSelectorSet = {
  username?: string;
  password?: string;
  submit?: string;
};

export type PlatformConfig = {
  id: string;
  name: string;
  loginUrl: string;
  dashboardUrl?: string;
  loginSuccessUrl?: string | RegExp;
  credentialEnvPrefix: string;
  selectors?: LoginSelectorSet;
  notes?: string;
};

export const platformConfigs: PlatformConfig[] = [
  {
    id: "douyin",
    name: "Douyin Creator Center",
    loginUrl: "https://creator.douyin.com/",
    dashboardUrl: "https://creator.douyin.com/creator-micro/home",
    loginSuccessUrl: /creator\.douyin\.com\/creator-micro/,
    credentialEnvPrefix: "CREATORFLOW_DOUYIN",
    notes: "Often requires QR, SMS, or slider verification. The saved browser state is reused after a successful login."
  },
  {
    id: "toutiao",
    name: "Toutiao Media Platform",
    loginUrl: "https://mp.toutiao.com/",
    dashboardUrl: "https://mp.toutiao.com/profile_v4/index",
    loginSuccessUrl: /mp\.toutiao\.com\/profile_v4/,
    credentialEnvPrefix: "CREATORFLOW_TOUTIAO"
  },
  {
    id: "xiaohongshu",
    name: "Xiaohongshu Creator Platform",
    loginUrl: "https://creator.xiaohongshu.com/",
    dashboardUrl: "https://creator.xiaohongshu.com/",
    loginSuccessUrl: /creator\.xiaohongshu\.com\/(creator|publish|home)/,
    credentialEnvPrefix: "CREATORFLOW_XIAOHONGSHU",
    notes: "The platform commonly favors QR or phone-based login, so selectors are intentionally configurable."
  },
  {
    id: "kuaishou",
    name: "Kuaishou Creator Service Platform",
    loginUrl: "https://cp.kuaishou.com/",
    dashboardUrl: "https://cp.kuaishou.com/",
    loginSuccessUrl: /cp\.kuaishou\.com\/(profile|article|video|home)/,
    credentialEnvPrefix: "CREATORFLOW_KUAISHOU"
  },
  {
    id: "bilibili",
    name: "Bilibili Creator Center",
    loginUrl: "https://member.bilibili.com/platform/home",
    dashboardUrl: "https://member.bilibili.com/platform/home",
    loginSuccessUrl: /member\.bilibili\.com\/platform\/home/,
    credentialEnvPrefix: "CREATORFLOW_BILIBILI"
  }
];

export function getPlatformConfig(platformId: string): PlatformConfig | undefined {
  return platformConfigs.find((platform) => platform.id === platformId);
}

export function getPlatformIds(): string[] {
  return platformConfigs.map((platform) => platform.id);
}
