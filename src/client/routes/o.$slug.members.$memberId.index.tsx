import { createFileRoute } from "@tanstack/react-router";
import { MemberProfileView } from "../views/MemberView";

export const Route = createFileRoute("/o/$slug/members/$memberId/")({
  component: MemberProfileView,
});
