import * as Schema from "effect/Schema";
import { NonNegativeInt } from "./baseSchemas.ts";

export const PAPLIBA_WORKBENCH_PARTITION = "persist:papliba-workbench";

export const PaplibaWorkbenchStatus = Schema.Literals(["stopped", "starting", "running", "error"]);
export type PaplibaWorkbenchStatus = typeof PaplibaWorkbenchStatus.Type;

export const PaplibaWorkbenchState = Schema.Struct({
  status: PaplibaWorkbenchStatus,
  url: Schema.NullOr(Schema.String),
  port: Schema.NullOr(NonNegativeInt),
  workspaceDir: Schema.NullOr(Schema.String),
  pid: Schema.NullOr(NonNegativeInt),
  error: Schema.NullOr(Schema.String),
});
export type PaplibaWorkbenchState = typeof PaplibaWorkbenchState.Type;

export const PaplibaWorkbenchStartInput = Schema.Struct({
  workspaceDir: Schema.optionalKey(Schema.String),
  forceRestart: Schema.optionalKey(Schema.Boolean),
});
export type PaplibaWorkbenchStartInput = typeof PaplibaWorkbenchStartInput.Type;

export function isLoopbackPaplibaWorkbenchUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:") return false;
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}
