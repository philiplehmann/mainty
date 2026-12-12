/** Occurrence IDs are "<taskId>:<YYYY-MM-DD>"; task IDs may contain colons. */
export function occurrenceId(taskId: string, date: string): string {
  return `${taskId}:${date}`;
}

export function splitOccurrenceId(id: string): {
  taskId: string;
  date: string;
} {
  const separator = id.lastIndexOf(":");
  return { taskId: id.slice(0, separator), date: id.slice(separator + 1) };
}
