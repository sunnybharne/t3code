import { useAtomValue } from "@effect/atom-react";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { GitBranchIcon } from "lucide-react";
import { memo, type ReactNode } from "react";

import {
  openOrToggleFloatingTool,
  useFloatingToolWindowStore,
} from "../../floatingToolWindowStore";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { SidebarDockedFooterControls } from "../sidebar/SidebarChrome";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebarMobile } from "../ui/sidebar";
import { AppBottomStatusBarContext, useStatusBarActiveTarget } from "./AppBottomStatusBarContext";
import { AppBottomStatusBarSystemLoad } from "./AppBottomStatusBarSystemLoad";
import { AppBottomStatusBarUsage } from "./AppBottomStatusBarUsage";

function NeovimIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M4 5.5 8.5 2v20L4 18.5v-13Z" fill="currentColor" fillOpacity="0.6" />
      <path d="M15.5 2 20 5.5v13L15.5 22V2Z" fill="currentColor" fillOpacity="0.8" />
      <path d="M4 5.5 8.5 2 20 18.5 15.5 22 4 5.5Z" fill="currentColor" />
    </svg>
  );
}

function StatusBarFloatingToolButton({
  tool,
  icon,
  tooltip,
  isOpen,
  isActive,
  disabled,
  onClick,
  children,
}: {
  readonly tool: "lazygit" | "nvim";
  readonly icon: ReactNode;
  readonly tooltip: string;
  readonly isOpen: boolean;
  readonly isActive: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          data-status-bar-tool={tool}
          aria-pressed={isActive}
          aria-disabled={disabled || undefined}
          onClick={disabled ? undefined : onClick}
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 font-mono text-2xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            disabled
              ? "cursor-not-allowed text-muted-foreground opacity-50"
              : isActive
                ? "cursor-pointer bg-sidebar-row-selected text-foreground hover:bg-sidebar-row-hover active:bg-sidebar-row-active"
                : isOpen
                  ? "cursor-pointer text-sidebar-foreground hover:bg-sidebar-row-hover hover:text-foreground active:bg-sidebar-row-active"
                  : "cursor-pointer text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground active:bg-sidebar-row-active",
          )}
        />
      }
      label={tooltip}
      side="top"
      sideOffset={8}
    >
      {icon}
      <span className="whitespace-nowrap">{children}</span>
      {isOpen ? (
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
      ) : null}
    </SharedTooltipTrigger>
  );
}

function AppBottomStatusBarFloatingTools({
  environmentId,
  gitCwd,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly gitCwd: string | null;
}) {
  const gt = useGT();
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const homeDirectory = useAtomValue(serverEnvironment.configValueAtom(environmentId), (config) =>
    config?.homeDirectory ? config.homeDirectory : null,
  );
  const lazygitWindow = useFloatingToolWindowStore((state) => state.windows.lazygit);
  const nvimWindow = useFloatingToolWindowStore((state) => state.windows.nvim);

  const lazygitCwd = gitCwd;
  const lazygitOpen = lazygitWindow?.open === true;
  const lazygitActive = lazygitOpen && !lazygitWindow.minimized;
  const lazygitDisabled = !canOperateTerminal || environmentId === null || lazygitCwd === null;
  const lazygitTooltip = !canOperateTerminal
    ? gt`Terminal access is disabled`
    : lazygitCwd === null
      ? gt`Open a project thread to launch Lazygit`
      : lazygitActive
        ? gt`Minimize Lazygit`
        : lazygitOpen
          ? gt`Restore Lazygit`
          : gt`Open Lazygit`;

  const nvimCwd = gitCwd ?? homeDirectory;
  const nvimOpen = nvimWindow?.open === true;
  const nvimActive = nvimOpen && !nvimWindow.minimized;
  const nvimDisabled = !canOperateTerminal || environmentId === null || nvimCwd === null;
  const nvimTooltip = !canOperateTerminal
    ? gt`Terminal access is disabled`
    : nvimCwd === null
      ? gt`Open a project thread to launch Neovim`
      : nvimActive
        ? gt`Minimize Neovim`
        : nvimOpen
          ? gt`Restore Neovim`
          : gt`Open Neovim`;

  return (
    <div className="flex shrink-0 items-center gap-0.5" data-status-bar-floating-tools="">
      <StatusBarFloatingToolButton
        tool="lazygit"
        icon={<GitBranchIcon className="size-3.5 shrink-0" aria-hidden="true" />}
        tooltip={lazygitTooltip}
        isOpen={lazygitOpen}
        isActive={lazygitActive}
        disabled={lazygitDisabled}
        onClick={() => {
          if (environmentId === null || lazygitCwd === null) return;
          openOrToggleFloatingTool({ tool: "lazygit", environmentId, cwd: lazygitCwd });
        }}
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product name */}
        {"Lazygit"}
      </StatusBarFloatingToolButton>
      <StatusBarFloatingToolButton
        tool="nvim"
        icon={<NeovimIcon className="size-3.5 shrink-0" />}
        tooltip={nvimTooltip}
        isOpen={nvimOpen}
        isActive={nvimActive}
        disabled={nvimDisabled}
        onClick={() => {
          if (environmentId === null || nvimCwd === null) return;
          openOrToggleFloatingTool({ tool: "nvim", environmentId, cwd: nvimCwd });
        }}
      >
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product name */}
        {"Neovim"}
      </StatusBarFloatingToolButton>
    </div>
  );
}

export const AppBottomStatusBar = memo(function AppBottomStatusBar({
  isElectron,
}: {
  readonly isElectron: boolean;
}) {
  const { isMobile } = useSidebarMobile();
  if (isMobile) return null;
  return <DesktopBottomStatusBar isElectron={isElectron} />;
});

function DesktopBottomStatusBar({ isElectron }: { readonly isElectron: boolean }) {
  const gt = useGT();
  const { environmentId, gitCwd } = useStatusBarActiveTarget();

  return (
    <footer
      data-app-bottom-status-bar=""
      aria-label={gt`Status bar`}
      className="relative z-20 hidden h-9 w-full shrink-0 items-center gap-1 border-t border-sidebar-border bg-sidebar px-2 text-2xs text-sidebar-foreground surface-grain select-none md:flex"
    >
      <SidebarDockedFooterControls isElectron={isElectron} />
      <AppBottomStatusBarContext />
      <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-sidebar-border" />
      <AppBottomStatusBarFloatingTools environmentId={environmentId} gitCwd={gitCwd} />
      {environmentId !== null ? (
        <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-sidebar-border" />
      ) : null}
      <AppBottomStatusBarSystemLoad environmentId={environmentId} />
      <AppBottomStatusBarUsage environmentId={environmentId} cwd={gitCwd} />
      <div aria-hidden="true" className={cn("min-w-2 flex-1", isElectron && "drag-region")} />
    </footer>
  );
}
