import { useState } from "react";
import { getMondayISO } from "../../shared/dates";
import {
  Button,
  CardGrid,
  EmptyState,
  Hint,
  ListSection,
  PageHeader,
  Stack,
} from "../components/ui";
import { useOrg } from "../org/context";
import { GroupPanel, TaskCard } from "./tasks/cards";
import { type Group, policyDescription, type Task } from "./tasks/format";
import { GroupEditor } from "./tasks/GroupEditor";
import { TaskEditor } from "./tasks/TaskEditor";

/** Recurring tasks, the groups that share an assignment rule, and their rotations. */
export function TasksView() {
  const { state, viewer, today, saving, save } = useOrg();
  const [dialog, setDialog] = useState<{
    kind: "task" | "group";
    id?: string;
  } | null>(null);
  const anchorWeek = getMondayISO(today);
  const close = () => setDialog(null);

  function upsert<T extends { id: string }>(list: T[], item: T): boolean {
    const index = list.findIndex((candidate) => candidate.id === item.id);
    if (index >= 0) list[index] = item;
    else list.push(item);
    return index >= 0;
  }

  function saveTask(task: Task, onError: (message: string) => void) {
    const draft = structuredClone(state);
    const existed = upsert(draft.tasks, task);
    void save(draft, existed ? "Task updated." : "Task created.", {
      onError,
    }).then((saved) => saved && close());
  }

  function saveGroup(group: Group, onError: (message: string) => void) {
    const draft = structuredClone(state);
    const existed = upsert(draft.groups, group);
    void save(draft, existed ? "Group updated." : "Group created.", {
      onError,
    }).then((saved) => saved && close());
  }

  function deleteTask(task: Task) {
    if (!viewer.isAdmin) return;
    if (
      !window.confirm(
        `Delete “${task.title}” and its saved completion history?`,
      )
    )
      return;
    const draft = structuredClone(state);
    draft.tasks = draft.tasks.filter((candidate) => candidate.id !== task.id);
    for (const occurrenceId of Object.keys(draft.occurrences))
      if (occurrenceId.startsWith(`${task.id}:`))
        delete draft.occurrences[occurrenceId];
    void save(draft, "Task deleted.");
  }

  function deleteGroup(group: Group) {
    if (!viewer.isAdmin) return;
    if (
      !window.confirm(
        `Delete “${group.name}”? Its tasks will keep this group's assignment policy as standalone tasks.`,
      )
    )
      return;
    const draft = structuredClone(state);
    for (const task of draft.tasks)
      if (task.groupId === group.id) {
        task.groupId = null;
        task.policy = structuredClone(group.policy);
      }
    draft.groups = draft.groups.filter(
      (candidate) => candidate.id !== group.id,
    );
    void save(
      draft,
      "Group deleted; its tasks kept the existing assignment policy.",
    );
  }

  const editTask = (id?: string) => {
    if (viewer.isAdmin) setDialog({ kind: "task", id });
  };
  const standalone = state.tasks.filter((task) => !task.groupId);
  return (
    <>
      <PageHeader
        eyebrow="Planning · Recurring work"
        title="Tasks & groups"
        subtitle="Set a schedule and decide whether each task has its own owner or shares a group's rotation."
        actions={
          viewer.isAdmin && (
            <>
              <Button
                icon="plus"
                onClick={() => setDialog({ kind: "group" })}
                data-testid="group-new"
              >
                New group
              </Button>
              <Button
                variant="primary"
                icon="plus"
                onClick={() => setDialog({ kind: "task" })}
                data-testid="task-new"
              >
                New task
              </Button>
            </>
          )
        }
      />
      <Stack gap="lg">
        {state.groups.length ? (
          <CardGrid>
            {state.groups.map((group) => (
              <GroupPanel
                key={group.id}
                state={state}
                group={group}
                tasks={state.tasks.filter((task) => task.groupId === group.id)}
                canEdit={viewer.isAdmin}
                edit={() => setDialog({ kind: "group", id: group.id })}
                deleteGroup={() => deleteGroup(group)}
                editTask={editTask}
                deleteTask={deleteTask}
              />
            ))}
          </CardGrid>
        ) : (
          <EmptyState>
            Create a group to share responsibility, or add a standalone task
            with its own assignment rule.
          </EmptyState>
        )}
        {standalone.length > 0 && (
          <ListSection title="Standalone tasks" testId="standalone-tasks">
            <CardGrid>
              {standalone.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  policy={task.policy && policyDescription(state, task.policy)}
                  canEdit={viewer.isAdmin}
                  edit={() => editTask(task.id)}
                  remove={() => deleteTask(task)}
                />
              ))}
            </CardGrid>
          </ListSection>
        )}
        <Hint>
          Absence cover is temporary and never advances the next scheduled
          rotation. Members' working schedules and absences are managed on their
          member pages.
        </Hint>
      </Stack>
      {dialog?.kind === "task" && (
        <TaskEditor
          key={`task-${dialog.id ?? "new"}`}
          state={state}
          task={state.tasks.find((task) => task.id === dialog.id)}
          selectedWeek={anchorWeek}
          saving={saving}
          onCancel={close}
          onSave={saveTask}
        />
      )}
      {dialog?.kind === "group" && (
        <GroupEditor
          key={`group-${dialog.id ?? "new"}`}
          state={state}
          group={state.groups.find((group) => group.id === dialog.id)}
          selectedWeek={anchorWeek}
          saving={saving}
          onCancel={close}
          onSave={saveGroup}
        />
      )}
    </>
  );
}
