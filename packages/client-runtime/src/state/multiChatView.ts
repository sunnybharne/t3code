import { scopeThreadRef, scopedThreadKey } from "../environment/scoped.ts";
import { isThreadWorking } from "./threadInbox.ts";
import {
  partitionThreadList,
  type PartitionableThread,
  type ThreadListSection,
} from "./threadList.ts";
import {
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
  type ThreadListStatus,
} from "./threadStatus.ts";

export type MultiChatBucket = "working" | "completed" | "settled";

export type MultiChatLayoutMode = "columns" | "grid";

export interface MultiChatFilters {
  readonly showWorking: boolean;
  readonly showCompleted: boolean;
  readonly showSettled: boolean;
}

export const DEFAULT_MULTI_CHAT_FILTERS: MultiChatFilters = {
  showWorking: true,
  showCompleted: true,
  showSettled: false,
};

export const DEFAULT_MULTI_CHAT_MAX_VISIBLE = 8;
export const MULTI_CHAT_SHOW_MORE_STEP = 4;
export const DEFAULT_MULTI_CHAT_SETTLED_LIMIT = 4;

export type MultiChatCandidateThread = PartitionableThread & ThreadListRowStatusInput;

export interface MultiChatEntry<T extends MultiChatCandidateThread> {
  readonly thread: T;
  readonly threadKey: string;
  readonly bucket: MultiChatBucket;
  readonly section: ThreadListSection;
  readonly status: ThreadListStatus;
}

export interface MultiChatBucketCounts {
  readonly working: number;
  readonly completed: number;
  readonly settled: number;
  readonly hidden: number;
}

export interface SelectMultiChatThreadsInput<T extends MultiChatCandidateThread> {
  readonly threads: readonly T[];
  readonly now: string;
  readonly scopedProjectKeys?: ReadonlySet<string> | null | undefined;
  readonly delegatedUnderParent?: ReadonlySet<string> | undefined;
  readonly filters: MultiChatFilters;
  readonly hiddenThreadKeys?: ReadonlySet<string> | undefined;
  readonly lastVisitedAtByKey?: Readonly<Record<string, string>> | undefined;
  readonly settledLimit?: number | undefined;
  readonly maxVisible?: number | undefined;
}

export interface MultiChatSelection<T extends MultiChatCandidateThread> {
  readonly entries: readonly MultiChatEntry<T>[];
  readonly totalMatchingCount: number;
  readonly overflowCount: number;
  readonly counts: MultiChatBucketCounts;
}

const WORKING_STATUSES: ReadonlySet<ThreadListStatus> = new Set([
  "working",
  "preparing",
  "waiting",
  "connecting",
  "reconnecting",
]);

export function classifyMultiChatBucket<T extends MultiChatCandidateThread>(
  thread: T,
  section: ThreadListSection,
  status: ThreadListStatus,
): MultiChatBucket | null {
  if (section === "snoozed") return null;
  if (section === "settled") return "settled";
  if (section === "working" || isThreadWorking(thread) || WORKING_STATUSES.has(status)) {
    return "working";
  }
  return "completed";
}

function isBucketEnabled(bucket: MultiChatBucket, filters: MultiChatFilters): boolean {
  switch (bucket) {
    case "working":
      return filters.showWorking;
    case "completed":
      return filters.showCompleted;
    case "settled":
      return filters.showSettled;
  }
}

export function selectMultiChatThreads<T extends MultiChatCandidateThread>(
  input: SelectMultiChatThreadsInput<T>,
): MultiChatSelection<T> {
  const partition = partitionThreadList({
    threads: input.threads,
    now: input.now,
    scopedProjectKeys: input.scopedProjectKeys,
    delegatedUnderParent: input.delegatedUnderParent,
    workingShelfEnabled: true,
  });

  const hiddenKeys = input.hiddenThreadKeys;
  const settledLimit = Math.max(0, input.settledLimit ?? DEFAULT_MULTI_CHAT_SETTLED_LIMIT);
  const maxVisible = Math.max(1, input.maxVisible ?? DEFAULT_MULTI_CHAT_MAX_VISIBLE);

  let workingCount = 0;
  let completedCount = 0;
  let settledCount = 0;
  let hiddenCount = 0;
  const matching: MultiChatEntry<T>[] = [];

  const visitSection = (section: ThreadListSection, items: readonly T[], limit?: number) => {
    let emitted = 0;
    for (const thread of items) {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      const lastVisitedAt =
        thread.lastVisitedAt === undefined
          ? input.lastVisitedAtByKey?.[key]
          : (thread.lastVisitedAt ?? undefined);
      const status = resolveThreadListRowStatus({
        ...thread,
        lastVisitedAt,
      });
      const bucket = classifyMultiChatBucket(thread, section, status);
      if (bucket === null) continue;

      if (bucket === "working") workingCount += 1;
      else if (bucket === "completed") completedCount += 1;
      else settledCount += 1;

      if (!isBucketEnabled(bucket, input.filters)) continue;
      if (limit !== undefined && emitted >= limit) continue;

      if (hiddenKeys?.has(key)) {
        hiddenCount += 1;
        continue;
      }

      emitted += 1;
      matching.push({ thread, threadKey: key, bucket, section, status });
    }
  };

  visitSection("pinned", partition.pinnedThreads);
  visitSection("active", partition.activeThreads);
  visitSection("working", partition.workingThreads);
  visitSection("settled", partition.settledThreads, settledLimit);

  const visible = matching.slice(0, maxVisible);
  return {
    entries: visible,
    totalMatchingCount: matching.length,
    overflowCount: Math.max(0, matching.length - visible.length),
    counts: {
      working: workingCount,
      completed: completedCount,
      settled: settledCount,
      hidden: hiddenCount,
    },
  };
}

/**
 * Keeps already-open panes in their existing visual slots so a thread moving from Working to
 * Completed does not shuffle columns under the user's cursor; new entries append in order.
 */
export function reconcileStableMultiChatOrder<T extends MultiChatCandidateThread>(
  previousKeys: readonly string[],
  entries: readonly MultiChatEntry<T>[],
): readonly MultiChatEntry<T>[] {
  if (previousKeys.length === 0 || entries.length < 2) return entries;
  const byKey = new Map(entries.map((entry) => [entry.threadKey, entry] as const));
  const ordered: MultiChatEntry<T>[] = [];
  const placed = new Set<string>();

  for (const key of previousKeys) {
    const entry = byKey.get(key);
    if (entry === undefined) continue;
    ordered.push(entry);
    placed.add(key);
  }
  for (const entry of entries) {
    if (!placed.has(entry.threadKey)) {
      ordered.push(entry);
    }
  }
  return ordered;
}
