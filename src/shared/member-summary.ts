export interface MemberSummary {
  usedVacationDays: number;
  scheduledWeeklyHours: number | null;
  absenceDays: Record<string, number>;
}
