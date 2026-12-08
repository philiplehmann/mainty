import { createFileRoute } from "@tanstack/react-router";
import { MemberLayout } from "../views/MemberView";

export const Route = createFileRoute("/o/$slug/members/$memberId")({
  component: MemberLayout,
});
