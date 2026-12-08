import { createFileRoute } from "@tanstack/react-router";
import { MemberAbsencesView } from "../views/MemberView";

export const Route = createFileRoute("/o/$slug/members/$memberId/absences")({
  component: MemberAbsencesView,
});
