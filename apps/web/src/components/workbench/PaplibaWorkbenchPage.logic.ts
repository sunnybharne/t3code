import { isLoopbackPaplibaWorkbenchUrl } from "@t3tools/contracts/paplibaWorkbench";

export const PAPLIBA_WORKBENCH_WORKSPACE_STORAGE_KEY = "t3code:papliba-workbench:workspace:v1";

export type PaplibaWorkbenchEmbedMode = "webview" | "browser-only" | "none";

export interface WorkbenchProjectOption {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
}

export function resolvePaplibaWorkbenchEmbedMode(input: {
  readonly isElectron: boolean;
  readonly workbenchUrl: string | null;
}): PaplibaWorkbenchEmbedMode {
  if (!input.workbenchUrl || !isLoopbackPaplibaWorkbenchUrl(input.workbenchUrl)) return "none";
  if (input.isElectron) return "webview";
  return "browser-only";
}

export function buildPaplibaWorkbenchEmbedUrl(input: {
  readonly baseUrl: string | null;
  readonly threadId?: string | null | undefined;
  readonly host?: string | undefined;
}): string | null {
  if (!input.baseUrl || !isLoopbackPaplibaWorkbenchUrl(input.baseUrl)) return null;
  try {
    const parsed = new URL(input.baseUrl);
    if (input.host) {
      parsed.searchParams.set("host", input.host);
    }
    const threadId = input.threadId?.trim();
    if (threadId) {
      parsed.searchParams.set("threadId", threadId);
    } else {
      parsed.searchParams.delete("threadId");
    }
    return parsed.toString();
  } catch {
    return input.baseUrl;
  }
}

export function isPaplibaWorkbenchToggleShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "code" | "key">,
  isMac: boolean,
): boolean {
  const modPressed = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modPressed || !event.altKey || event.shiftKey) return false;
  return event.code === "KeyW" || event.key.toLowerCase() === "w";
}

function isScratchWorkspace(workspaceRoot: string): boolean {
  const normalized = workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
  return normalized.endsWith("/.t3/scratch") || normalized.endsWith("/.sunnycode/scratch");
}

function isPaplibaWorkbenchRepo(project: WorkbenchProjectOption): boolean {
  const normalized = project.workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
  return (
    normalized.endsWith("/papliba-workbench") ||
    project.title.trim().toLowerCase() === "papliba-workbench"
  );
}

export function filterLocalWorkbenchProjects(
  projects: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly workspaceRoot: string;
    readonly environmentId: string;
  }>,
  environmentId: string | null,
): ReadonlyArray<WorkbenchProjectOption> {
  if (!environmentId) return [];
  const seenRoots = new Set<string>();
  const filtered: WorkbenchProjectOption[] = [];
  for (const project of projects) {
    if (project.environmentId !== environmentId) continue;
    const root = project.workspaceRoot.trim();
    if (!root || isScratchWorkspace(root)) continue;
    const key = root.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
    if (seenRoots.has(key)) continue;
    seenRoots.add(key);
    filtered.push({
      id: project.id,
      title: project.title,
      workspaceRoot: root,
    });
  }
  return filtered.toSorted((left, right) => left.title.localeCompare(right.title));
}

export function selectInitialWorkbenchWorkspace(input: {
  readonly requestedWorkspace?: string | undefined;
  readonly runningWorkspace?: string | null | undefined;
  readonly savedWorkspace?: string | null | undefined;
  readonly projects: ReadonlyArray<WorkbenchProjectOption>;
}): string | null {
  const requested = input.requestedWorkspace?.trim();
  if (requested) return requested;

  const running = input.runningWorkspace?.trim();
  if (running) return running;

  const saved = input.savedWorkspace?.trim();
  if (saved && input.projects.some((project) => project.workspaceRoot === saved)) {
    return saved;
  }

  const workbenchProject = input.projects.find(isPaplibaWorkbenchRepo);
  if (workbenchProject) return workbenchProject.workspaceRoot;

  return input.projects[0]?.workspaceRoot ?? null;
}
