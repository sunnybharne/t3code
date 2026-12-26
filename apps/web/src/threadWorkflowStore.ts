import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { createMemoryStorage, resolveStorage } from "./lib/storage";
import { randomUUID } from "./lib/utils";

export const WORKFLOW_NODE_STATUSES = ["todo", "in_progress", "done", "blocked"] as const;
export type WorkflowNodeStatus = (typeof WORKFLOW_NODE_STATUSES)[number];

export interface ThreadWorkflowCustomNode {
  readonly id: string;
  /** `null` attaches directly under the thread's root box. */
  readonly parentId: string | null;
  readonly title: string;
  readonly status: WorkflowNodeStatus;
  readonly colorIndex: number;
}

export interface ThreadWorkflowState {
  readonly nodes: ReadonlyArray<ThreadWorkflowCustomNode>;
}

const EMPTY_WORKFLOW_STATE: ThreadWorkflowState = {
  nodes: [],
};

const EMPTY_SPLIT_CHECKS: Readonly<Record<string, ThreadId>> = {};

const WORKFLOW_STORAGE_KEY = "t3code:thread-workflow:v1";

function isWorkflowNodeStatus(value: unknown): value is WorkflowNodeStatus {
  return value === "todo" || value === "in_progress" || value === "done" || value === "blocked";
}

function isCustomNode(value: unknown): value is ThreadWorkflowCustomNode {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    (candidate.parentId === null || typeof candidate.parentId === "string") &&
    typeof candidate.title === "string" &&
    isWorkflowNodeStatus(candidate.status) &&
    typeof candidate.colorIndex === "number" &&
    Number.isInteger(candidate.colorIndex) &&
    candidate.colorIndex >= 0
  );
}

function nextWorkflowStatus(status: WorkflowNodeStatus): WorkflowNodeStatus {
  const index = WORKFLOW_NODE_STATUSES.indexOf(status);
  return WORKFLOW_NODE_STATUSES[(index + 1) % WORKFLOW_NODE_STATUSES.length] ?? "todo";
}

function collectSubtreeIds(
  nodes: ReadonlyArray<ThreadWorkflowCustomNode>,
  rootId: string,
): Set<string> {
  const removed = new Set<string>([rootId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const node of nodes) {
      if (node.parentId !== null && removed.has(node.parentId) && !removed.has(node.id)) {
        removed.add(node.id);
        expanded = true;
      }
    }
  }
  return removed;
}

interface ThreadWorkflowStoreState {
  byThreadKey: Record<string, ThreadWorkflowState>;
  splitChecksByThreadKey: Record<string, Record<string, ThreadId>>;
  addNode: (
    ref: ScopedThreadRef,
    input: {
      readonly parentId?: string | null;
      readonly title: string;
      readonly status?: WorkflowNodeStatus;
    },
  ) => string | null;
  renameNode: (ref: ScopedThreadRef, nodeId: string, title: string) => void;
  setNodeStatus: (ref: ScopedThreadRef, nodeId: string, status: WorkflowNodeStatus) => void;
  cycleNodeStatus: (ref: ScopedThreadRef, nodeId: string) => void;
  removeNode: (ref: ScopedThreadRef, nodeId: string) => void;
  setSplitCheckThread: (ref: ScopedThreadRef, checkKey: string, threadId: ThreadId) => void;
  resetThread: (ref: ScopedThreadRef) => void;
  removeThread: (ref: ScopedThreadRef) => void;
}

export const useThreadWorkflowStore = create<ThreadWorkflowStoreState>()(
  persist(
    (set) => ({
      byThreadKey: {},
      splitChecksByThreadKey: {},
      addNode: (ref, input) => {
        const trimmed = input.title.trim();
        if (trimmed.length === 0) return null;
        const id = randomUUID();
        const key = scopedThreadKey(ref);
        set((state) => {
          const current = state.byThreadKey[key] ?? EMPTY_WORKFLOW_STATE;
          const parentId =
            input.parentId !== undefined &&
            input.parentId !== null &&
            current.nodes.some((node) => node.id === input.parentId)
              ? input.parentId
              : null;
          const siblingCount = current.nodes.filter((node) => node.parentId === parentId).length;
          const nextNode: ThreadWorkflowCustomNode = {
            id,
            parentId,
            title: trimmed,
            status: input.status ?? "todo",
            colorIndex: (siblingCount + 1) % 6,
          };
          return {
            byThreadKey: {
              ...state.byThreadKey,
              [key]: { nodes: [...current.nodes, nextNode] },
            },
          };
        });
        return id;
      },
      renameNode: (ref, nodeId, title) => {
        const trimmed = title.trim();
        if (trimmed.length === 0) return;
        const key = scopedThreadKey(ref);
        set((state) => {
          const current = state.byThreadKey[key];
          if (!current) return state;
          let changed = false;
          const nodes = current.nodes.map((node) => {
            if (node.id !== nodeId || node.title === trimmed) return node;
            changed = true;
            return { ...node, title: trimmed };
          });
          if (!changed) return state;
          return { byThreadKey: { ...state.byThreadKey, [key]: { nodes } } };
        });
      },
      setNodeStatus: (ref, nodeId, status) => {
        const key = scopedThreadKey(ref);
        set((state) => {
          const current = state.byThreadKey[key];
          if (!current) return state;
          let changed = false;
          const nodes = current.nodes.map((node) => {
            if (node.id !== nodeId || node.status === status) return node;
            changed = true;
            return { ...node, status };
          });
          if (!changed) return state;
          return { byThreadKey: { ...state.byThreadKey, [key]: { nodes } } };
        });
      },
      cycleNodeStatus: (ref, nodeId) => {
        const key = scopedThreadKey(ref);
        set((state) => {
          const current = state.byThreadKey[key];
          if (!current) return state;
          let changed = false;
          const nodes = current.nodes.map((node) => {
            if (node.id !== nodeId) return node;
            changed = true;
            return { ...node, status: nextWorkflowStatus(node.status) };
          });
          if (!changed) return state;
          return { byThreadKey: { ...state.byThreadKey, [key]: { nodes } } };
        });
      },
      removeNode: (ref, nodeId) => {
        const key = scopedThreadKey(ref);
        set((state) => {
          const current = state.byThreadKey[key];
          if (!current || !current.nodes.some((node) => node.id === nodeId)) return state;
          const removedIds = collectSubtreeIds(current.nodes, nodeId);
          const remaining = current.nodes.filter((node) => !removedIds.has(node.id));
          if (remaining.length === 0) {
            const { [key]: _removed, ...rest } = state.byThreadKey;
            return { byThreadKey: rest };
          }
          return { byThreadKey: { ...state.byThreadKey, [key]: { nodes: remaining } } };
        });
      },
      setSplitCheckThread: (ref, checkKey, threadId) => {
        const key = scopedThreadKey(ref);
        set((state) => {
          const current = state.splitChecksByThreadKey[key];
          if (current?.[checkKey] === threadId) return state;
          return {
            splitChecksByThreadKey: {
              ...state.splitChecksByThreadKey,
              [key]: { ...current, [checkKey]: threadId },
            },
          };
        });
      },
      resetThread: (ref) => {
        const key = scopedThreadKey(ref);
        set((state) => {
          if (!(key in state.byThreadKey)) return state;
          const { [key]: _removed, ...rest } = state.byThreadKey;
          return { byThreadKey: rest };
        });
      },
      removeThread: (ref) => {
        const key = scopedThreadKey(ref);
        set((state) => {
          const hasNodes = key in state.byThreadKey;
          const hasChecks = key in state.splitChecksByThreadKey;
          if (!hasNodes && !hasChecks) return state;
          const { [key]: _removedNodes, ...restNodes } = state.byThreadKey;
          const { [key]: _removedChecks, ...restChecks } = state.splitChecksByThreadKey;
          return {
            ...(hasNodes ? { byThreadKey: restNodes } : {}),
            ...(hasChecks ? { splitChecksByThreadKey: restChecks } : {}),
          };
        });
      },
    }),
    {
      name: WORKFLOW_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => {
        try {
          return resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined);
        } catch {
          return createMemoryStorage();
        }
      }),
      partialize: (state) => ({ byThreadKey: state.byThreadKey }),
      merge: (persisted, current) => {
        if (!persisted || typeof persisted !== "object") return current;
        const rawMap = (persisted as { byThreadKey?: unknown }).byThreadKey;
        if (!rawMap || typeof rawMap !== "object") return current;
        const byThreadKey: Record<string, ThreadWorkflowState> = {};
        for (const [key, entry] of Object.entries(rawMap as Record<string, unknown>)) {
          if (!entry || typeof entry !== "object") continue;
          const rawNodes = (entry as { nodes?: unknown }).nodes;
          if (!Array.isArray(rawNodes)) continue;
          const nodes = rawNodes.filter(isCustomNode);
          if (nodes.length > 0) byThreadKey[key] = { nodes };
        }
        return { ...current, byThreadKey };
      },
    },
  ),
);

export function selectThreadWorkflowState(
  byThreadKey: Record<string, ThreadWorkflowState>,
  ref: ScopedThreadRef | null | undefined,
): ThreadWorkflowState {
  if (!ref) return EMPTY_WORKFLOW_STATE;
  return byThreadKey[scopedThreadKey(ref)] ?? EMPTY_WORKFLOW_STATE;
}

export function selectThreadWorkflowSplitChecks(
  splitChecksByThreadKey: Record<string, Record<string, ThreadId>>,
  ref: ScopedThreadRef | null | undefined,
): Readonly<Record<string, ThreadId>> {
  if (!ref) return EMPTY_SPLIT_CHECKS;
  return splitChecksByThreadKey[scopedThreadKey(ref)] ?? EMPTY_SPLIT_CHECKS;
}
