import { createFileRoute } from "@tanstack/react-router";
import { requireFeature } from "../org/guards";
import { MemberAbsencesView } from "../views/MemberView";

export const Route = createFileRoute("/o/$slug/members/$memberId/absences")({
  beforeLoad: requireFeature("absences"),
  component: MemberAbsencesView,
});
