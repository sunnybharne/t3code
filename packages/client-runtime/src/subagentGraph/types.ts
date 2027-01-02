export type SubagentGraphViewMode = "list" | "graph";
export type SubagentGraphStatus = "running" | "done" | "failed" | "stopped";
export type SubagentGraphFilter = "all" | "running" | "done" | "failed";
export type SubagentGraphNodeKind = "hub" | "agent" | "cluster" | "workflow";
export type SubagentGraphNodeShape = "hex" | "orb" | "diamond" | "ring";
export type SubagentGraphEdgeKind = "spawn" | "cluster" | "wave" | "workflow";

export interface SubagentGraphRemoteChild {
  readonly environmentId: string;
  readonly threadId: string;
  readonly label: string;
}

export interface SubagentGraphItem {
  readonly id: string;
  readonly parentId: string | null;
  readonly label: string;
  readonly status: SubagentGraphStatus;
  readonly rawStatus: string;
  readonly isWorkflow: boolean;
  readonly isRemote: boolean;
  readonly remoteLabel: string | null;
  readonly isForked: boolean;
  readonly depth: number;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly lastActivityAt: number;
  readonly childCount: number;
  readonly modelLabel: string | null;
  readonly branchLabel: string | null;
  readonly stepLabel: string;
  readonly shortStepLabel: string;
  readonly previewText: string | null;
  readonly failureText: string | null;
  readonly attentionLabel: string | null;
  readonly tags: readonly string[];
  readonly childThreadId: string | null;
  readonly remoteChild: SubagentGraphRemoteChild | null;
  readonly canStop: boolean;
  readonly stopKey: string | null;
  readonly rowKey: string;
}

export interface SubagentGraphSummary {
  readonly total: number;
  readonly running: number;
  readonly done: number;
  readonly failed: number;
  readonly stopped: number;
  readonly earliestStartAt: number | null;
}

export interface SubagentGraphNode {
  readonly id: string;
  readonly label: string;
  readonly kind: SubagentGraphNodeKind;
  readonly shape: SubagentGraphNodeShape;
  readonly status: SubagentGraphStatus;
  readonly isActive: boolean;
  readonly isHub: boolean;
  readonly item: SubagentGraphItem | null;
  readonly clusterId: string | null;
  readonly clusterLabel: string | null;
  readonly waveIndex: number;
  readonly startedAt: number;
  readonly lastActivityAt: number;
  readonly activityScore: number;
  readonly modelLabel: string | null;
  readonly branchLabel: string | null;
  readonly stepLabel: string;
  readonly shortStepLabel: string;
  readonly tags: readonly string[];
  readonly matchesQuery: boolean;
  degree: number;
  inDegree: number;
  outDegree: number;
  radius: number;
  color: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  pinned: boolean;
}

export interface SubagentGraphEdge {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly source: SubagentGraphNode;
  readonly target: SubagentGraphNode;
  readonly kind: SubagentGraphEdgeKind;
  readonly isRunning: boolean;
  readonly bidirectional: boolean;
  readonly curveOffset: number;
  readonly phase: number;
  readonly weight: number;
}

export interface SubagentGraphCluster {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly nodeIds: readonly string[];
  cx: number;
  cy: number;
  cz: number;
  radius: number;
}

export interface SubagentGraphModel {
  readonly nodes: SubagentGraphNode[];
  readonly edges: SubagentGraphEdge[];
  readonly clusters: SubagentGraphCluster[];
  readonly nodeMap: ReadonlyMap<string, SubagentGraphNode>;
  readonly newlySpawnedIds: readonly string[];
  readonly matchedIds: ReadonlySet<string>;
}

export interface SubagentGraphPathResult {
  readonly nodeIds: ReadonlySet<string>;
  readonly edgeIds: ReadonlySet<string>;
  readonly orderedNodeIds: readonly string[];
}

export interface SubagentGraphNeighbor {
  readonly node: SubagentGraphNode;
  readonly direction: "in" | "out" | "both";
  readonly edgeKind: SubagentGraphEdgeKind;
}

export interface SubagentGraphCameraState {
  panX: number;
  panY: number;
  zoom: number;
  yaw: number;
  pitch: number;
  distance: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface SubagentGraphProjectedPoint {
  readonly sx: number;
  readonly sy: number;
  readonly scale: number;
  readonly depth: number;
  readonly visible: boolean;
}
