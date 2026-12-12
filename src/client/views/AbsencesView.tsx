import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { isEffective } from "../../shared/absence-review";
import { type AbsenceStatus, absenceStatusValues } from "../../shared/types";
import {
  AbsenceEditor,
  AbsenceList,
  absenceStatusLabel,
} from "../components/absences";
import {
  Button,
  Checkbox,
  FilterTabs,
  PageHeader,
  Select,
  Stat,
  StatGrid,
  Toolbar,
  ToolbarField,
} from "../components/ui";
import { EVERYONE } from "../lib/search";
import { useOrg } from "../org/context";

const route = getRouteApi("/o/$slug/absences");

/**
 * Every absence in the organization for administrators, starting with the
 * requests that wait for a decision. Filters live in the URL.
 */
export function AbsencesView() {
  const { state, today } = useOrg();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const status = search.status ?? "pending";
  const memberId = search.member ?? EVERYONE;
  const includePast = search.past ?? false;
  const [adding, setAdding] = useState(false);
  const count = (value: AbsenceStatus) =>
    state.absences.filter((absence) => absence.status === value).length;
  const awayToday = new Set(
    state.absences
      .filter(
        (absence) =>
          isEffective(absence) &&
          absence.startDate <= today &&
          absence.endDate >= today,
      )
      .map((absence) => absence.memberId),
  ).size;
  const shown = state.absences.filter(
    (absence) =>
      (status === "all" || absence.status === status) &&
      (memberId === EVERYONE || absence.memberId === memberId) &&
      // Open requests stay visible until they are decided, even in the past.
      (includePast || absence.status === "pending" || absence.endDate >= today),
  );
  return (
    <>
      <PageHeader
        eyebrow="People · Time away"
        title="Absence requests"
        subtitle="Approve or reject requested time off and answer questions about it. Absences you record yourself are approved right away."
        actions={
          <Button
            variant="primary"
            icon="plus"
            data-testid="absence-new"
            onClick={() => setAdding(true)}
          >
            Record absence
          </Button>
        }
      />
      <StatGrid columns={4}>
        <Stat
          icon="away"
          value={count("pending")}
          label="waiting for a decision"
          tone="amber"
        />
        <Stat
          icon="check"
          value={count("approved")}
          label="approved"
          tone="green"
        />
        <Stat
          icon="close"
          value={count("rejected")}
          label="rejected"
          tone="red"
        />
        <Stat
          icon="users"
          value={awayToday}
          label="people away today"
          tone="blue"
        />
      </StatGrid>
      <Toolbar
        end={
          <>
            <ToolbarField label="Person">
              <Select
                size="sm"
                aria-label="Filter by person"
                data-testid="absences-person"
                value={memberId}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setSearch({ member: value === EVERYONE ? undefined : value });
                }}
              >
                <option value={EVERYONE}>Everyone</option>
                {state.team.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </ToolbarField>
            <Checkbox
              label="Include past"
              data-testid="absences-include-past"
              checked={includePast}
              onChange={(event) =>
                setSearch({ past: event.currentTarget.checked || undefined })
              }
            />
          </>
        }
      >
        <FilterTabs
          label="Filter by status"
          testId="absence-status"
          value={status}
          onChange={(value) =>
            setSearch({ status: value === "pending" ? undefined : value })
          }
          options={[
            ...absenceStatusValues.map((value) => ({
              value,
              label: absenceStatusLabel[value],
              count: count(value),
            })),
            { value: "all" as const, label: "All" },
          ]}
        />
      </Toolbar>
      <AbsenceList
        absences={shown}
        showMember
        empty={
          status === "pending"
            ? "No requests are waiting for a decision."
            : "No absences match these filters."
        }
      />
      {adding && <AbsenceEditor onClose={() => setAdding(false)} />}
    </>
  );
}
