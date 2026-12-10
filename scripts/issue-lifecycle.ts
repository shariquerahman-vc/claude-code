// Single source of truth for issue lifecycle labels, timeouts, and messages.

export const lifecycle = [
  {
    label: "invalid",
    days: 3,
    reason: "this doesn't appear to be about Claude Code",
    nudge: "This doesn't appear to be about [Claude Code](https://github.com/anthropics/claude-code). For general Anthropic support, visit [support.anthropic.com](https://support.anthropic.com).",
  },
  {
    label: "needs-repro",
    days: 7,
    reason: "we still need reproduction steps to investigate",
    nudge: "We weren't able to reproduce this. Could you provide steps to trigger the issue — what you ran, what happened, and what you expected?",
  },
  {
    label: "needs-info",
    days: 7,
    reason: "we still need a bit more information to move forward",
    nudge: "We need more information to continue investigating. Can you make sure to include your Claude Code version (`claude --version`), OS, and any error messages or logs?",
  },
  {
    label: "stale",
    days: 14,
    reason: "inactive for too long",
    nudge: "This issue has been automatically marked as stale due to inactivity.",
  },
  {
    label: "autoclose",
    days: 14,
    reason: "inactive for too long",
    nudge: "This issue has been marked for automatic closure.",
  },
] as const;

export type LifecycleLabel = (typeof lifecycle)[number]["label"];

export const STALE_UPVOTE_THRESHOLD = 10;

// Issues with any of these labels are never marked or closed as stale.
export const STALE_EXEMPT_LABELS = ["has repro", "reproduced", "data-loss", "high-priority"];

type LifecycleEntry = (typeof lifecycle)[number];

/** The comment that warns an author before their issue is closed for `entry`. */
export function nudgeBodyOf(entry: LifecycleEntry): string {
  return `${entry.nudge} This issue will be closed automatically if there's no activity within ${entry.days} days.`;
}

type CommentView = { body?: string; created_at: string; user?: { type: string } | null };

/**
 * Whether the author was warned before closure. Labels added with GITHUB_TOKEN
 * (the triage job's) raise no event, so the warning workflow may never have run.
 *
 * - `missing`: no warning exists; post it, and close no sooner than `days` later.
 * - `pending`: warned, but less than `days` ago.
 * - `served`: warned at least `days` ago; the issue may close.
 */
export function warningStateOf(
  comments: readonly CommentView[],
  entry: LifecycleEntry,
  cutoff: Date
): "missing" | "pending" | "served" {
  const body = nudgeBodyOf(entry);
  const warning = comments.find((c) => c.user?.type === "Bot" && c.body === body);

  if (!warning) return "missing";

  return new Date(warning.created_at) > cutoff ? "pending" : "served";
}

