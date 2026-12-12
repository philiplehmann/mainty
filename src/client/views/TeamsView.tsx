import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { MaintenanceState } from "../../shared/types";
import { PeoplePicker } from "../components/people-picker";
import {
  Badge,
  Button,
  Card,
  CardGrid,
  CardHeader,
  EmptyState,
  FieldGroup,
  FormActions,
  FormGrid,
  IconButton,
  Modal,
  PageHeader,
} from "../components/ui";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { useOrg } from "../org/context";
import { idFor, memberName } from "../org/format";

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
            <Button
              variant="primary"
              icon="plus"
              onClick={() => setDialog({})}
              data-testid="team-new"
            >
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
  return (
    <Link
      to="/o/$slug/members/$memberId"
      params={{ slug: org, memberId: id }}
      className="rounded-full hover:ring-1 hover:ring-emerald-300"
      data-testid={`team-member-${id}`}
    >
      <Badge>{memberName(state, id)}</Badge>
    </Link>
  );
}

interface TeamFormValues {
  name: string;
  shareAbsences: boolean;
  memberIds: string[];
}

/** The team with its members in roster order. */
function teamFromForm(
  state: MaintenanceState,
  id: string,
  values: TeamFormValues,
): Team {
  const selected = new Set(values.memberIds);
  return {
    id,
    name: values.name.trim(),
    shareAbsences: values.shareAbsences,
    memberIds: state.team
      .map((person) => person.id)
      .filter((memberId) => selected.has(memberId)),
  };
}

function TeamEditor({
  state,
  team,
  saving,
  onCancel,
  onSave,
}: {
  state: MaintenanceState;
  team?: Team;
  saving: boolean;
  onCancel: () => void;
  onSave: (team: Team, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const [id] = useState(() => team?.id ?? idFor("team"));
  // Keep inactive people who are already in the team so saving doesn't drop them silently.
  const candidates = state.team.filter(
    (person) => person.active || team?.memberIds.includes(person.id),
  );
  const form = useAppForm({
    defaultValues: {
      name: team?.name ?? "",
      shareAbsences: team?.shareAbsences ?? true,
      memberIds: team?.memberIds ?? [],
    } as TeamFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.StateModel.state.properties.teams.items,
        (values: TeamFormValues) => teamFromForm(state, id, values),
        { fields: { memberIds: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onSave(teamFromForm(state, id, value), setError);
    },
  });
  return (
    <Modal
      title={team ? "Edit team" : "Create a team"}
      testId="team-dialog"
      eyebrow="Calendar sharing"
      description="When sharing is on, team members see each other's absences in their calendar subscription."
      onClose={onCancel}
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="name">
            {(field) => (
              <field.TextField label="Team name" testId="team-name" />
            )}
          </form.AppField>
          <FieldGroup legend="Members">
            <form.Field name="memberIds">
              {(field) => (
                <PeoplePicker
                  people={candidates}
                  selected={field.state.value}
                  onChange={(ids) => field.handleChange(ids)}
                  kept={team?.memberIds}
                />
              )}
            </form.Field>
          </FieldGroup>
          <form.AppField name="shareAbsences">
            {(field) => (
              <field.CheckboxField
                label="Members can see each other's absences in their calendar"
                hint="Only the absence type is shared; notes stay private."
                data-testid="team-share-absences"
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <form.SubmitButton disabled={saving} testId="team-save">
                Save team
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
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
    // Keyed by name: tests know the names of the teams they create.
    <Card as="article" aria-label={team.name} testId={`team-card-${team.name}`}>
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
                testId="team-edit"
              />
            )}
            {onDelete && (
              <IconButton
                icon="trash"
                danger
                label={`Delete ${team.name}`}
                onClick={onDelete}
                testId="team-delete"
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
