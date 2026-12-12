/**
 * Upper bounds for a whole organization's plan. They sit far above real use but
 * keep one organization from making plan saves and calendar feeds expensive for
 * the shared server.
 */
export const STATE_LIMITS = {
  team: 200,
  groups: 100,
  tasks: 500,
  teams: 100,
  absences: 20_000,
  /** Completed or reassigned occurrences accumulate over the years. */
  occurrences: 200_000,
} as const;
