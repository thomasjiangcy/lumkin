import type { AppleToken } from "./apple-token.ts";

export interface Env {
  readonly APPLE_APP: string;
  readonly APPLE_PUSH_URL: string;
  readonly APPLE_TEAM: string;
  readonly APPLE_KEY_ID: string;
  readonly APPLE_KEY: string;
  readonly SEALING_KEYS: string;
  readonly APPLE_TOKEN: DurableObjectNamespace<AppleToken>;
  readonly REGISTERING: RateLimit;
  readonly SENDING: RateLimit;
}
