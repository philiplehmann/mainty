import { useQuery } from "@tanstack/react-query";
import { fetchProjects } from "./api";

/** The organization's projects and tasks, shared by the Projects and Time tracking pages. */
export function useProjects(org: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["projects", org],
    queryFn: () => fetchProjects(org),
    staleTime: 30_000,
  });
}
