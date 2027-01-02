import * as Schema from "effect/Schema";
import { IsoDateTime, RunId, ThreadId } from "./baseSchemas.ts";

export const ThreadVoiceCompanionRole = Schema.Literals(["user", "assistant"]);
export type ThreadVoiceCompanionRole = typeof ThreadVoiceCompanionRole.Type;

export const ThreadVoiceCompanionTurn = Schema.Struct({
  role: ThreadVoiceCompanionRole,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)),
});
export type ThreadVoiceCompanionTurn = typeof ThreadVoiceCompanionTurn.Type;

export const ThreadVoiceCompanionAskInput = Schema.Struct({
  threadId: ThreadId,
  /** Omit or leave empty for an initial spoken briefing of what changed, what did not, and what needs attention. */
  question: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_000))),
  /** Prior Q&A turns in this companion session for follow-up context. */
  history: Schema.optionalKey(Schema.Array(ThreadVoiceCompanionTurn).check(Schema.isMaxLength(20))),
  /** True when triggered automatically on run completion rather than an interactive prompt. */
  autoBriefing: Schema.optionalKey(Schema.Boolean),
  /** True when the user explicitly requests a fresh briefing, bypassing the server cache. */
  forceRefresh: Schema.optionalKey(Schema.Boolean),
});
export type ThreadVoiceCompanionAskInput = typeof ThreadVoiceCompanionAskInput.Type;

export const ThreadVoiceCompanionAskResult = Schema.Struct({
  threadId: ThreadId,
  threadTitle: Schema.String,
  runId: Schema.NullOr(RunId),
  status: Schema.String,
  /** Readable summary or answer displayed in the Voice Companion panel. */
  answer: Schema.String,
  /** Conversational plain-text version optimized for TTS playback (no markdown or raw code). */
  spokenText: Schema.String,
  generatedAt: IsoDateTime,
  cached: Schema.Boolean,
});
export type ThreadVoiceCompanionAskResult = typeof ThreadVoiceCompanionAskResult.Type;

export class ThreadVoiceCompanionError extends Schema.TaggedError<ThreadVoiceCompanionError>()(
  "ThreadVoiceCompanionError",
  {
    reason: Schema.Literals(["thread-not-found", "generation-failed", "unavailable"]),
    detail: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.detail) return this.detail;
    switch (this.reason) {
      case "thread-not-found":
        return "The selected thread could not be found.";
      case "generation-failed":
        return "The voice companion could not generate an update for this thread.";
      case "unavailable":
        return "The voice companion is currently unavailable.";
    }
  }
}
