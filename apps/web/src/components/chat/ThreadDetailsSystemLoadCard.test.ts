import type { HostPressure, HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import { describe, expect, it } from "vite-plus/test";

import { resolveSystemLoadSummary, shortenGpuName } from "./ThreadDetailsSystemLoadCard.logic";

const GB = 1024 * 1024 * 1024;

function makeSnapshot(
  overrides: Partial<HostResourcesSnapshot> = {},
): Pick<
  HostResourcesSnapshot,
  | "cpuUtilization"
  | "cpuCount"
  | "availableMemoryBytes"
  | "totalMemoryBytes"
  | "gpuUtilization"
  | "gpuName"
  | "gpuMemoryUsedBytes"
  | "gpuMemoryTotalBytes"
> {
  return {
    cpuUtilization: 0.12,
    cpuCount: 10,
    availableMemoryBytes: 16 * GB,
    totalMemoryBytes: 32 * GB,
    gpuUtilization: 0.08,
    gpuName: "Apple M2 Pro",
    gpuMemoryUsedBytes: 2 * GB,
    gpuMemoryTotalBytes: null,
    ...overrides,
  };
}

describe("resolveSystemLoadSummary", () => {
  it("reports an idle Mac with neutral tones", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.12,
        gpuUtilization: 0.08,
        availableMemoryBytes: 16 * GB,
        totalMemoryBytes: 32 * GB,
      }),
    });

    expect(summary).toMatchObject({
      cpuPercent: 12,
      gpuPercent: 8,
      ramPercent: 50,
      cpuTone: null,
      gpuTone: null,
      ramTone: null,
      status: "idle",
      tone: null,
      gpuShortName: "M2 Pro",
    });
  });

  it("reports moderate load with neutral tones", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.42,
        gpuUtilization: 0.18,
        availableMemoryBytes: Math.round(32 * GB * 0.28),
        totalMemoryBytes: 32 * GB,
      }),
    });

    expect(summary).toMatchObject({
      cpuPercent: 42,
      gpuPercent: 18,
      ramPercent: 72,
      cpuTone: null,
      gpuTone: null,
      ramTone: null,
      status: "moderate",
      tone: null,
    });
  });

  it("reports moderate load when RAM is at least 60% even if CPU and GPU are idle", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.05,
        gpuUtilization: 0.04,
        availableMemoryBytes: Math.round(32 * GB * 0.35),
        totalMemoryBytes: 32 * GB,
      }),
    });

    expect(summary).toMatchObject({
      cpuPercent: 5,
      gpuPercent: 4,
      ramPercent: 65,
      status: "moderate",
      tone: null,
    });
  });

  it("reports busy status with warning tones when GPU and RAM are elevated", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.3,
        gpuUtilization: 0.75,
        availableMemoryBytes: Math.round(32 * GB * 0.18),
        totalMemoryBytes: 32 * GB,
        gpuName: "NVIDIA GeForce RTX 5060 Laptop GPU",
      }),
    });

    expect(summary).toMatchObject({
      cpuPercent: 30,
      gpuPercent: 75,
      ramPercent: 82,
      cpuTone: null,
      gpuTone: "warning",
      ramTone: "warning",
      status: "busy",
      tone: "warning",
      gpuShortName: "RTX 5060",
    });
  });

  it("escalates to busy when host pressure is elevated even with lower utilization", () => {
    const pressure: Pick<HostPressure, "cpu" | "memory"> = {
      cpu: "elevated",
      memory: "none",
    };
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.4,
        gpuUtilization: 0.1,
        availableMemoryBytes: 20 * GB,
        totalMemoryBytes: 32 * GB,
      }),
      pressure,
    });

    expect(summary).toMatchObject({
      cpuTone: "warning",
      gpuTone: null,
      ramTone: null,
      status: "busy",
      tone: "warning",
    });
  });

  it("reports heavy load when CPU hits 92%", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.92,
        gpuUtilization: 0.2,
        availableMemoryBytes: 18 * GB,
        totalMemoryBytes: 32 * GB,
      }),
    });

    expect(summary).toMatchObject({
      cpuPercent: 92,
      cpuTone: "error",
      gpuTone: null,
      ramTone: null,
      status: "heavy",
      tone: "error",
    });
  });

  it("reports heavy load when memory pressure is severe even below 90% RAM", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.18,
        gpuUtilization: 0.1,
        availableMemoryBytes: 10 * GB,
        totalMemoryBytes: 32 * GB,
      }),
      pressure: { cpu: "none", memory: "severe" },
    });

    expect(summary).toMatchObject({
      ramPercent: 69,
      ramTone: "error",
      status: "heavy",
      tone: "error",
    });
  });

  it("reports heavy load when GPU hits 85% or RAM hits 90%", () => {
    const gpuHeavy = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.2,
        gpuUtilization: 0.85,
        availableMemoryBytes: 20 * GB,
        totalMemoryBytes: 32 * GB,
      }),
    });
    expect(gpuHeavy).toMatchObject({
      gpuPercent: 85,
      gpuTone: "error",
      status: "heavy",
      tone: "error",
    });

    const ramHeavy = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 0.2,
        gpuUtilization: 0.1,
        availableMemoryBytes: Math.round(32 * GB * 0.1),
        totalMemoryBytes: 32 * GB,
      }),
    });
    expect(ramHeavy).toMatchObject({
      ramPercent: 90,
      ramTone: "error",
      status: "heavy",
      tone: "error",
    });
  });

  it("handles missing or null GPU and CPU telemetry gracefully", () => {
    const withoutGpu = resolveSystemLoadSummary({
      snapshot: {
        cpuUtilization: 0.15,
        cpuCount: 8,
        availableMemoryBytes: 20 * GB,
        totalMemoryBytes: 32 * GB,
      },
    });
    expect(withoutGpu).toMatchObject({
      cpuPercent: 15,
      gpuPercent: null,
      ramPercent: 38,
      gpuTone: null,
      gpuShortName: null,
      status: "idle",
      tone: null,
    });

    const nullReadings = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: null,
        gpuUtilization: null,
        gpuName: null,
        availableMemoryBytes: 0,
        totalMemoryBytes: 0,
      }),
    });
    expect(nullReadings).toMatchObject({
      cpuPercent: null,
      gpuPercent: null,
      ramPercent: null,
      cpuTone: null,
      gpuTone: null,
      ramTone: null,
      gpuShortName: null,
      status: "idle",
      tone: null,
    });
  });

  it("clamps out-of-range fractions and memory values", () => {
    const summary = resolveSystemLoadSummary({
      snapshot: makeSnapshot({
        cpuUtilization: 1.4,
        gpuUtilization: -0.2,
        availableMemoryBytes: 40 * GB,
        totalMemoryBytes: 32 * GB,
      }),
    });

    expect(summary).toMatchObject({
      cpuPercent: 100,
      gpuPercent: 0,
      ramPercent: 0,
      usedMemoryBytes: 0,
      availableMemoryBytes: 32 * GB,
      cpuTone: "error",
      status: "heavy",
      tone: "error",
    });
  });
});

describe("shortenGpuName", () => {
  it("strips verbose vendor and suffix noise across Apple, NVIDIA, AMD, and Intel GPUs", () => {
    expect(shortenGpuName("Apple M2 Pro")).toBe("M2 Pro");
    expect(shortenGpuName("Apple M4 Max")).toBe("M4 Max");
    expect(shortenGpuName("NVIDIA GeForce RTX 5060 Laptop GPU")).toBe("RTX 5060");
    expect(shortenGpuName("NVIDIA GeForce RTX 4090")).toBe("RTX 4090");
    expect(shortenGpuName("AMD Radeon RX 7900 XTX")).toBe("RX 7900 XTX");
    expect(shortenGpuName("AMD Radeon(TM) Graphics")).toBe("Radeon Graphics");
    expect(shortenGpuName("AMD Radeon Pro 5500M")).toBe("Radeon Pro 5500M");
    expect(shortenGpuName("Intel(R) Iris(R) Xe Graphics")).toBe("Iris Xe");
    expect(shortenGpuName("Intel(R) Arc(TM) A770 Graphics")).toBe("Arc A770");
  });

  it("returns null for empty or missing GPU names", () => {
    expect(shortenGpuName(undefined)).toBeNull();
    expect(shortenGpuName(null)).toBeNull();
    expect(shortenGpuName("")).toBeNull();
    expect(shortenGpuName("   ")).toBeNull();
  });
});
