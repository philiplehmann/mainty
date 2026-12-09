import { useQuery } from "@tanstack/react-query";
import { useOrg } from "../org/context";
import { fetchMemberSummary } from "./api";

export function useMemberSummary(memberId: string) {
  const { org, state, today } = useOrg();
  return useQuery({
    queryKey: ["member-summary", org, memberId, today, state.revision],
    queryFn: () => fetchMemberSummary(org, memberId, today),
    staleTime: 30_000,
  });
}
