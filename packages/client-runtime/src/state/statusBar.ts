import { mSource, msg, type M } from "gt-i18n";

import type { ThreadListStatus } from "./threadStatus.ts";

export type StatusBarTone = "neutral" | "accent" | "warning" | "error";

export interface StatusBarModeBadge {
  readonly kind: "working" | "approval" | "input" | "failed" | "limited" | "waiting" | "connecting";
  readonly label: string;
  readonly tone: StatusBarTone;
}

export function resolveStatusBarModeBadge(
  status: ThreadListStatus | null | undefined,
  resolve: M = mSource,
): StatusBarModeBadge | null {
  switch (status) {
    case "working":
    case "preparing":
      return {
        kind: "working",
        label: resolve(msg({ context: "status bar mode" })`Working`),
        tone: "accent",
      };
    case "approval":
      return {
        kind: "approval",
        label: resolve(msg({ context: "status bar mode" })`Approval`),
        tone: "warning",
      };
    case "input":
    case "action":
    case "request":
      return {
        kind: "input",
        label: resolve(msg({ context: "status bar mode" })`Needs you`),
        tone: "warning",
      };
    case "failed":
      return {
        kind: "failed",
        label: resolve(msg({ context: "status bar mode" })`Failed`),
        tone: "error",
      };
    case "limited":
      return {
        kind: "limited",
        label: resolve(msg({ context: "status bar mode" })`Limited`),
        tone: "error",
      };
    case "waiting":
      return {
        kind: "waiting",
        label: resolve(msg({ context: "status bar mode" })`Waiting`),
        tone: "neutral",
      };
    case "connecting":
    case "reconnecting":
      return {
        kind: "connecting",
        label: resolve(msg({ context: "status bar mode" })`Connecting`),
        tone: "warning",
      };
    case "offline":
      return {
        kind: "connecting",
        label: resolve(msg({ context: "status bar mode" })`Offline`),
        tone: "error",
      };
    case "ready":
    case null:
    case undefined:
      return null;
  }
}
