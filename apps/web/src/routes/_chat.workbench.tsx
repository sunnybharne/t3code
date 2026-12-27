import { createFileRoute } from "@tanstack/react-router";

import {
  PaplibaWorkbenchPage,
  type PaplibaWorkbenchSearch,
} from "../components/workbench/PaplibaWorkbenchPage";

export const Route = createFileRoute("/_chat/workbench")({
  validateSearch: (raw: Record<string, unknown>): PaplibaWorkbenchSearch => ({
    workspace:
      typeof raw.workspace === "string" && raw.workspace.trim().length > 0
        ? raw.workspace.trim()
        : undefined,
  }),
  component: PaplibaWorkbenchPage,
});
