import * as Schema from "effect/Schema";
import { NonNegativeInt } from "./baseSchemas.ts";

export const ANTIGRAVITY_VOICE_HUB_PARTITION = "persist:antigravity-voice-hub";

export const AntigravityVoiceHubStatus = Schema.Literals([
  "stopped",
  "starting",
  "running",
  "error",
]);
export type AntigravityVoiceHubStatus = typeof AntigravityVoiceHubStatus.Type;

export const AntigravityVoiceHubState = Schema.Struct({
  status: AntigravityVoiceHubStatus,
  url: Schema.NullOr(Schema.String),
  port: Schema.NullOr(NonNegativeInt),
  cwd: Schema.NullOr(Schema.String),
  pid: Schema.NullOr(NonNegativeInt),
  error: Schema.NullOr(Schema.String),
});
export type AntigravityVoiceHubState = typeof AntigravityVoiceHubState.Type;

export const AntigravityVoiceHubStartInput = Schema.Struct({
  cwd: Schema.optionalKey(Schema.String),
  forceRestart: Schema.optionalKey(Schema.Boolean),
});
export type AntigravityVoiceHubStartInput = typeof AntigravityVoiceHubStartInput.Type;

export function isLoopbackAntigravityHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:") return false;
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}
