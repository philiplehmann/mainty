import {
  Link,
  Outlet,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { Feature } from "../../shared/features";
import { canManageMember } from "../../shared/permissions";
import type { OrganizationSummary } from "../../shared/types";
import { NotificationBell } from "../components/notifications";
import {
  Avatar,
  Button,
  CountBadge,
  formatDate,
  Icon,
  type IconName,
  Logo,
  NavItem,
  Select,
  TextLink,
} from "../components/ui";
import { avatarUrl, fileUrl } from "../lib/api";
import { useOrg } from "./context";
import { activeMembers, roleLabels } from "./format";

type OrgPath =
  | "/o/$slug"
  | "/o/$slug/tasks"
  | "/o/$slug/members"
  | "/o/$slug/teams"
  | "/o/$slug/holidays"
  | "/o/$slug/absences"
  | "/o/$slug/time"
  | "/o/$slug/work-hours"
  | "/o/$slug/projects"
  | "/o/$slug/expenses"
  | "/o/$slug/audit"
  | "/o/$slug/integrations"
  | "/o/$slug/settings";

function NavLink({
  to,
  icon,
  label,
  badge = 0,
  exact = false,
}: {
  to: OrgPath;
  icon: IconName;
  label: string;
  /** A count shown next to the label, e.g. open requests. */
  badge?: number;
  exact?: boolean;
}) {
  const { org } = useOrg();
  return (
    <NavItem
      to={to}
      params={{ slug: org }}
      activeOptions={{ exact }}
      data-testid={`nav-${to === "/o/$slug" ? "plan" : to.slice("/o/$slug/".length)}`}
    >
      <Icon name={icon} size={17} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <CountBadge count={badge} label="waiting" />
    </NavItem>
  );
}

function NavSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="mb-5">
      <div className="mb-2 px-2 text-[10px] font-bold uppercase tracking-[.12em] text-emerald-100/45">
        {title}
      </div>
      <div className="planner-nav grid gap-1">{children}</div>
    </div>
  );
}

/** Sidebar navigation and header around the current organization page. */
export function Shell() {
  const { org, viewer, state, today, organizations, notify } = useOrg();
  const members = activeMembers(state);
  const me = state.team.find((person) => person.id === viewer.teamMemberId);
  // On phones the navigation folds into a menu that closes after each move.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // biome-ignore lint/correctness/useExhaustiveDependencies: close on every page change
  useEffect(() => setMenuOpen(false), [pathname]);
  const has = (feature: Feature) => viewer.features.includes(feature);
  const pendingAbsences = has("absences")
    ? state.absences.filter(
        (absence) =>
          absence.status === "pending" &&
          canManageMember(viewer, absence.memberId),
      ).length
    : 0;
  return (
    <div
      data-testid="org-shell"
      className="planner-shell min-h-screen grid grid-cols-[248px_minmax(0,1fr)] bg-stone-50 text-slate-800"
    >
      <aside className="planner-sidebar sticky top-0 flex h-screen min-h-screen flex-col overflow-y-auto bg-emerald-950 px-4 py-6 text-emerald-50 max-[850px]:py-3">
        <div className="mb-8 flex items-center gap-3 px-2 max-[850px]:mb-0">
          <Logo
            src={fileUrl(org, viewer.organizationLogoFileId)}
            className="planner-logo h-10 w-10 rounded-xl bg-emerald-800 text-emerald-100"
            testId="nav-logo"
          >
            <Icon name="tasks" size={21} />
          </Logo>
          <div>
            <div className="font-bold tracking-tight">Maintenance</div>
            <div className="mt-0.5 text-[10px] font-semibold tracking-[.12em] text-emerald-200/60">
              TEAM PLANNER
            </div>
          </div>
          <button
            type="button"
            aria-expanded={menuOpen}
            data-testid="nav-menu"
            aria-controls={menuId}
            onClick={() => setMenuOpen((open) => !open)}
            className="ml-auto hidden items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-emerald-50 hover:bg-white/[.06] max-[850px]:inline-flex"
          >
            <Icon name={menuOpen ? "close" : "menu"} size={15} />
            Menu
            <CountBadge count={pendingAbsences} label="waiting" />
          </button>
        </div>
        <div
          id={menuId}
          className={`flex flex-1 flex-col max-[850px]:mt-4 ${menuOpen ? "" : "max-[850px]:hidden"}`}
        >
          <nav aria-label="Main navigation">
            {has("planning") && (
              <NavSection title="Planning">
                <NavLink
                  to="/o/$slug"
                  exact
                  icon="calendar"
                  label="Plan ahead"
                />
                <NavLink
                  to="/o/$slug/tasks"
                  icon="tasks"
                  label="Tasks & groups"
                />
              </NavSection>
            )}
            <NavSection title="People">
              <NavLink to="/o/$slug/members" icon="users" label="Members" />
              {has("teams") && (
                <NavLink to="/o/$slug/teams" icon="team" label="Teams" />
              )}
              {viewer.isAdmin && (
                <NavLink
                  to="/o/$slug/holidays"
                  icon="calendar"
                  label="Public holidays"
                />
              )}
              {has("absences") && (
                <NavLink
                  to="/o/$slug/absences"
                  icon="away"
                  label={viewer.isAdmin ? "Absence requests" : "My absences"}
                  badge={pendingAbsences}
                />
              )}
            </NavSection>
            {(has("time") || has("expenses")) && (
              <NavSection title="Records">
                {has("time") && (
                  <NavLink
                    to="/o/$slug/time"
                    icon="timer"
                    label="Time tracking"
                  />
                )}
                {has("time") && (
                  <NavLink
                    to="/o/$slug/work-hours"
                    icon="clock"
                    label="Work hours"
                  />
                )}
                {has("projects") && (
                  <NavLink
                    to="/o/$slug/projects"
                    icon="spark"
                    label="Projects"
                  />
                )}
                {has("expenses") && (
                  <NavLink
                    to="/o/$slug/expenses"
                    icon="receipt"
                    label="Expenses"
                  />
                )}
              </NavSection>
            )}
            {viewer.isAdmin && (
              <NavSection title="Administration">
                <NavLink to="/o/$slug/audit" icon="history" label="Audit log" />
                {has("projects") && (
                  <NavLink
                    to="/o/$slug/integrations"
                    icon="link"
                    label="Integrations"
                  />
                )}
                <NavLink
                  to="/o/$slug/settings"
                  icon="settings"
                  label="Organization"
                />
              </NavSection>
            )}
          </nav>
          <NavItem
            to="/o/$slug/members/$memberId"
            params={{ slug: org, memberId: viewer.teamMemberId }}
            className="mt-auto border border-white/10"
            data-testid="nav-my-profile"
          >
            <Avatar
              name={me?.name ?? viewer.name}
              src={me ? avatarUrl(org, me) : null}
              size="sm"
            />
            <span className="min-w-0">
              <span className="block truncate">My profile</span>
              <span
                data-testid="nav-my-profile-role"
                className="block truncate text-[10px] font-normal opacity-60"
              >
                {roleLabels[viewer.role]}
              </span>
            </span>
          </NavItem>
        </div>
      </aside>
      <section className="min-w-0">
        <header className="flex min-h-[68px] flex-wrap items-center justify-end gap-3 border-b border-stone-200/80 bg-white/80 px-8 py-2">
          <OrganizationSwitcher
            current={viewer.organizationSlug}
            organizations={organizations}
          />
          {(has("absences") || has("expenses")) && (
            <NotificationBell
              key={org}
              org={org}
              memberId={viewer.teamMemberId}
              today={today}
              isAdmin={viewer.isAdmin}
              notify={notify}
            />
          )}
          <span
            data-testid="header-viewer"
            className="text-xs text-stone-500 max-[850px]:hidden"
          >
            {viewer.name} · {roleLabels[viewer.role]}
          </span>
          <TextLink to="/account" data-testid="account-link">
            Sign-in security
          </TextLink>
          <Button
            size="sm"
            data-testid="sign-out"
            onClick={async () => {
              await fetch("/api/auth/sign-out", {
                method: "POST",
                credentials: "include",
              });
              window.location.reload();
            }}
          >
            Sign out
          </Button>
          <div className="flex pl-1 max-[850px]:hidden">
            {members.slice(0, 5).map((person, index) => (
              <Link
                key={person.id}
                to="/o/$slug/members/$memberId"
                params={{ slug: org, memberId: person.id }}
                title={person.name}
                aria-label={person.name}
                className="-ml-1.5 rounded-full border-2 border-white"
              >
                <Avatar
                  name={person.name}
                  src={avatarUrl(org, person)}
                  size="sm"
                  tone={(["green", "amber", "blue"] as const)[index % 3]}
                />
              </Link>
            ))}
          </div>
          <span className="text-xs font-semibold text-stone-600 max-[850px]:hidden">
            {formatDate(today, {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </span>
        </header>
        <main className="page-gutter mx-auto max-w-[1480px] px-10 py-9">
          <Outlet />
        </main>
      </section>
    </div>
  );
}

/** Header menu for switching between the user's organizations. */
function OrganizationSwitcher({
  current,
  organizations,
}: {
  current: string;
  organizations: OrganizationSummary[];
}) {
  const navigate = useNavigate();
  return (
    <label className="mr-auto flex items-center gap-2 text-xs text-stone-500">
      <span className="font-semibold uppercase tracking-[.12em] text-[10px]">
        Organization
      </span>
      <Select
        size="sm"
        aria-label="Switch organization"
        data-testid="org-switcher"
        value={current}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value === "__choose")
            void navigate({ to: "/", search: { choose: true } });
          else void navigate({ to: "/o/$slug", params: { slug: value } });
        }}
        className="max-w-[260px] font-semibold"
      >
        {organizations.map((organization) => (
          <option key={organization.id} value={organization.slug}>
            {organization.name}
          </option>
        ))}
        <option value="__choose">All organizations / new…</option>
      </Select>
    </label>
  );
}
