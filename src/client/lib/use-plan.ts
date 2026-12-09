import { useQuery } from "@tanstack/react-query";
import { useOrg } from "../org/context";
import { fetchPlan } from "./api";

/** Fetch only while a view displaying this range is mounted. */
export function usePlan(start: string, weeks: number, enabled = true) {
  const { org, state } = useOrg();
  return useQuery({
    queryKey: ["plan", org, state.revision, start, weeks],
    queryFn: () => fetchPlan(org, start, weeks),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}
