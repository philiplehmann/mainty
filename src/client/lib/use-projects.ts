import { useQuery } from "@tanstack/react-query";
import { fetchProjects } from "./api";

/** The organization's projects and tasks, shared by the Projects and Time tracking pages. */
export function useProjects(org: string) {
  return useQuery({
    queryKey: ["projects", org],
    queryFn: () => fetchProjects(org),
    staleTime: 30_000,
  });
}
