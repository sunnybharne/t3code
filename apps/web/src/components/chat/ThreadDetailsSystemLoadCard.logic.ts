import type { HostPressure, HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";

export type SystemLoadTone = "error" | "warning" | null;
export type SystemLoadStatus = "idle" | "moderate" | "busy" | "heavy";

export interface SystemLoadSummaryInput {
  readonly snapshot: Pick<
    HostResourcesSnapshot,
    | "cpuUtilization"
    | "cpuCount"
    | "availableMemoryBytes"
    | "totalMemoryBytes"
    | "gpuUtilization"
    | "gpuName"
    | "gpuMemoryUsedBytes"
    | "gpuMemoryTotalBytes"
  >;
  readonly pressure?: Pick<HostPressure, "cpu" | "memory"> | undefined;
}

export interface SystemLoadSummary {
  readonly cpuPercent: number | null;
  readonly gpuPercent: number | null;
  readonly ramPercent: number | null;
  readonly cpuTone: SystemLoadTone;
  readonly gpuTone: SystemLoadTone;
  readonly ramTone: SystemLoadTone;
  readonly status: SystemLoadStatus;
  readonly tone: SystemLoadTone;
  readonly usedMemoryBytes: number;
  readonly availableMemoryBytes: number;
  readonly totalMemoryBytes: number;
  readonly gpuShortName: string | null;
}

function clampPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.round(Math.max(0, Math.min(1, fraction)) * 100);
}

export function shortenGpuName(name: string | null | undefined): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  const cleaned = trimmed
    .replace(/\((?:R|TM|C)\)|[®™©]/gi, "")
    .replace(/^Apple\s+/i, "")
    .replace(/^NVIDIA\s+(?:Corporation\s+)?(?:GeForce\s+)?/i, "")
    .replace(/^AMD\s+(?:Radeon\s+(?=(?:RX|R\d|Vega|VII)\b))?/i, "")
    .replace(/^Intel\s+/i, "")
    .replace(
      /\s+(?:Laptop\s+GPU|Mobile\s+GPU|Desktop\s+GPU|Series\s+GPU|GPU|Graphics\s+Card)$/i,
      "",
    )
    .replace(/\s+Graphics$/i, (match, offset: number, full: string) => {
      const prefix = full.slice(0, offset).trim();
      return /^(?:Radeon|UHD|HD|Arc|Iris)$/i.test(prefix) ? match : "";
    })
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || trimmed;
}

export function resolveSystemLoadSummary({
  snapshot,
  pressure,
}: SystemLoadSummaryInput): SystemLoadSummary {
  const cpuPercent =
    snapshot.cpuUtilization === null ? null : clampPercent(snapshot.cpuUtilization);
  const gpuPercent = snapshot.gpuUtilization == null ? null : clampPercent(snapshot.gpuUtilization);
  const totalMemoryBytes = Math.max(0, snapshot.totalMemoryBytes);
  const availableMemoryBytes = Math.min(
    totalMemoryBytes,
    Math.max(0, snapshot.availableMemoryBytes),
  );
  const usedMemoryBytes = totalMemoryBytes - availableMemoryBytes;
  const ramPercent = totalMemoryBytes > 0 ? clampPercent(usedMemoryBytes / totalMemoryBytes) : null;

  const cpuTone: SystemLoadTone =
    pressure?.cpu === "severe" || (cpuPercent !== null && cpuPercent >= 85)
      ? "error"
      : pressure?.cpu === "elevated" || (cpuPercent !== null && cpuPercent >= 65)
        ? "warning"
        : null;

  const gpuTone: SystemLoadTone =
    gpuPercent !== null && gpuPercent >= 85
      ? "error"
      : gpuPercent !== null && gpuPercent >= 65
        ? "warning"
        : null;

  const ramTone: SystemLoadTone =
    pressure?.memory === "severe" || (ramPercent !== null && ramPercent >= 90)
      ? "error"
      : pressure?.memory === "elevated" || (ramPercent !== null && ramPercent >= 78)
        ? "warning"
        : null;

  const maxComputePercent = Math.max(cpuPercent ?? 0, gpuPercent ?? 0);

  let status: SystemLoadStatus;
  let tone: SystemLoadTone;
  if (cpuTone === "error" || gpuTone === "error" || ramTone === "error") {
    status = "heavy";
    tone = "error";
  } else if (
    cpuTone === "warning" ||
    gpuTone === "warning" ||
    ramTone === "warning" ||
    maxComputePercent >= 65
  ) {
    status = "busy";
    tone = "warning";
  } else if (maxComputePercent >= 25 || (ramPercent ?? 0) >= 60) {
    status = "moderate";
    tone = null;
  } else {
    status = "idle";
    tone = null;
  }

  return {
    cpuPercent,
    gpuPercent,
    ramPercent,
    cpuTone,
    gpuTone,
    ramTone,
    status,
    tone,
    usedMemoryBytes,
    availableMemoryBytes,
    totalMemoryBytes,
    gpuShortName: shortenGpuName(snapshot.gpuName),
  };
}
