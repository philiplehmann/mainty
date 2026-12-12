import { Link } from "@tanstack/react-router";
import type { FormEvent } from "react";
import { useState } from "react";
import type { MaintenanceState } from "../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardGrid,
  CardHeader,
  Checkbox,
  CheckboxList,
  EmptyState,
  Field,
  FieldGroup,
  FormActions,
  FormError,
  FormGrid,
  IconButton,
  Input,
  ListFilter,
  Modal,
  matchesFilter,
  PageHeader,
} from "../components/ui";
import { useOrg } from "../org/context";
import { idFor } from "../org/format";

type Team = MaintenanceState["teams"][number];

/** Teams decide whose absences people see in their calendar subscriptions. */
export function TeamsView() {
  const { state, viewer, saving, save } = useOrg();
  const [dialog, setDialog] = useState<{ id?: string } | null>(null);

  function saveTeam(team: Team, onError: (message: string) => void) {
    const draft = structuredClone(state);
    const index = draft.teams.findIndex((item) => item.id === team.id);
    if (index >= 0) draft.teams[index] = team;
    else draft.teams.push(team);
    void save(draft, index >= 0 ? "Team updated." : "Team created.", {
      onError,
    }).then((saved) => saved && setDialog(null));
  }

  function deleteTeam(team: Team) {
    if (!viewer.isAdmin) return;
    if (!window.confirm(`Delete the team “${team.name}”?`)) return;
    const draft = structuredClone(state);
    draft.teams = draft.teams.filter((candidate) => candidate.id !== team.id);
    void save(draft, "Team deleted.");
  }

  return (
    <>
      <PageHeader
        eyebrow="People · Calendar sharing"
        title="Teams"
        subtitle="Teams decide whose absences appear in each person's calendar subscription. A person can belong to several teams."
        actions={
          viewer.isAdmin && (
            <Button variant="primary" icon="plus" onClick={() => setDialog({})}>
              New team
            </Button>
          )
        }
      />
      {state.teams.length ? (
        <CardGrid>
          {state.teams.map((team) => (
            <TeamRow
              key={team.id}
              state={state}
              team={team}
              onEdit={
                viewer.isAdmin ? () => setDialog({ id: team.id }) : undefined
              }
              onDelete={viewer.isAdmin ? () => deleteTeam(team) : undefined}
            />
          ))}
        </CardGrid>
      ) : (
        <EmptyState>
          No teams yet.
          {viewer.isAdmin
            ? " Create one to share absences between its members' calendars."
            : ""}
        </EmptyState>
      )}
      {dialog && (
        <TeamEditor
          key={`team-${dialog.id ?? "new"}`}
          state={state}
          team={state.teams.find((team) => team.id === dialog.id)}
          saving={saving}
          onCancel={() => setDialog(null)}
          onSave={saveTeam}
        />
      )}
    </>
  );
}

/** Links to a member's page. */
function MemberChip({ id, state }: { id: string; state: MaintenanceState }) {
  const { org } = useOrg();
  const person = state.team.find((candidate) => candidate.id === id);
  return (
    <Link
      to="/o/$slug/members/$memberId"
      params={{ slug: org, memberId: id }}
      className="rounded-full hover:ring-1 hover:ring-emerald-300"
    >
      <Badge>
        {person?.name ?? "Unknown member"}
        {person?.active === false ? " (inactive)" : ""}
      </Badge>
    </Link>
  );
}

function TeamEditor({
  state,
  team,
  saving,
  onCancel,
  onSave,
}: {
  state: MaintenanceState;
  team?: MaintenanceState["teams"][number];
  saving: boolean;
  onCancel: () => void;
  onSave: (
    team: MaintenanceState["teams"][number],
    onError: (message: string) => void,
  ) => void;
}) {
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  // Keep inactive people who are already in the team so saving doesn't drop them silently.
  const candidates = state.team.filter(
    (person) => person.active || team?.memberIds.includes(person.id),
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const formData = new FormData(event.currentTarget);
    const selected = new Set(formData.getAll("memberIds").map(String));
    onSave(
      {
        id: team?.id ?? idFor("team"),
        name: String(formData.get("name") ?? "").trim(),
        shareAbsences: formData.get("shareAbsences") === "on",
        memberIds: state.team
          .map((person) => person.id)
          .filter((id) => selected.has(id)),
      },
      setError,
    );
  }
  return (
    <Modal
      title={team ? "Edit team" : "Create a team"}
      eyebrow="Calendar sharing"
      description="When sharing is on, team members see each other's absences in their calendar subscription."
      onClose={onCancel}
    >
      <form onSubmit={submit}>
        <FormGrid>
          <Field label="Team name">
            <Input
              name="name"
              required
              maxLength={100}
              defaultValue={team?.name ?? ""}
            />
          </Field>
          <FieldGroup legend="Members">
            {candidates.length > 10 && (
              <ListFilter
                label="Find a person"
                value={filter}
                onChange={setFilter}
                shown={
                  candidates.filter((person) =>
                    matchesFilter(person.name, filter),
                  ).length
                }
                total={candidates.length}
              />
            )}
            {candidates.length ? (
              <CheckboxList>
                {candidates.map((person) => (
                  <Checkbox
                    key={person.id}
                    // Hidden, not removed, so filtering keeps the choices.
                    hidden={!matchesFilter(person.name, filter)}
                    name="memberIds"
                    value={person.id}
                    defaultChecked={team?.memberIds.includes(person.id)}
                    label={
                      <>
                        {person.name}
                        {!person.active && (
                          <span className="ml-1 text-[10px] text-stone-400">
                            inactive
                          </span>
                        )}
                      </>
                    }
                  />
                ))}
              </CheckboxList>
            ) : (
              <EmptyState>Add team members first.</EmptyState>
            )}
          </FieldGroup>
          <Checkbox
            name="shareAbsences"
            defaultChecked={team?.shareAbsences ?? true}
            label="Members can see each other's absences in their calendar"
            hint="Only the absence type is shared; notes stay private."
          />
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={saving}>
              Save team
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

function TeamRow({
  state,
  team,
  onEdit,
  onDelete,
}: {
  state: MaintenanceState;
  team: MaintenanceState["teams"][number];
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  return (
    <Card as="article" aria-label={team.name}>
      <CardHeader
        title={<h2 className="m-0 text-sm font-bold">{team.name}</h2>}
        badges={
          <Badge tone={team.shareAbsences ? "green" : "neutral"}>
            {team.shareAbsences ? "Absences shared" : "Absences private"}
          </Badge>
        }
        actions={
          <>
            {onEdit && (
              <IconButton
                icon="edit"
                label={`Edit ${team.name}`}
                onClick={onEdit}
              />
            )}
            {onDelete && (
              <IconButton
                icon="trash"
                danger
                label={`Delete ${team.name}`}
                onClick={onDelete}
              />
            )}
          </>
        }
      >
        <div className="mt-1 flex flex-wrap gap-1.5">
          {team.memberIds.length ? (
            team.memberIds.map((id) => (
              <MemberChip key={id} id={id} state={state} />
            ))
          ) : (
            <span>No members</span>
          )}
        </div>
      </CardHeader>
    </Card>
  );
}
