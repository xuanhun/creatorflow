import type { PlatformConfig } from "../platforms.js";

export type PlatformCredentials = {
  username?: string;
  password?: string;
};

export function getCredentials(platform: PlatformConfig): PlatformCredentials {
  return {
    username: process.env[`${platform.credentialEnvPrefix}_USERNAME`],
    password: process.env[`${platform.credentialEnvPrefix}_PASSWORD`]
  };
}

export function hasCompleteCredentials(credentials: PlatformCredentials): boolean {
  return Boolean(credentials.username && credentials.password);
}
