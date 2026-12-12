import type { MaintenanceState } from "../../../shared/types";
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  IconButton,
  Panel,
} from "../../components/ui";
import {
  type Group,
  policyBadge,
  policyDescription,
  type Task,
  taskSchedule,
} from "./format";

/** A group with its rule and its tasks. */
export function GroupPanel({
  state,
  group,
  tasks,
  canEdit,
  edit,
  deleteGroup,
  editTask,
  deleteTask,
}: {
  state: MaintenanceState;
  group: Group;
  tasks: Task[];
  canEdit: boolean;
  edit: () => void;
  deleteGroup: () => void;
  editTask: (id: string) => void;
  deleteTask: (task: Task) => void;
}) {
  return (
    <Panel
      title={group.name}
      label={`Group ${group.name}`}
      // Keyed by name: tests know the names of the groups they create.
      testId={`group-card-${group.name}`}
      subtitle={
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone="green">
            {tasks.length} task{tasks.length === 1 ? "" : "s"}
          </Badge>
          <Badge>{policyBadge(group.policy)}</Badge>
          <span>{policyDescription(state, group.policy)}</span>
        </span>
      }
      actions={
        canEdit && (
          <>
            <IconButton
              icon="edit"
              label="Edit group"
              onClick={edit}
              testId="group-edit"
            />
            <IconButton
              icon="trash"
              label="Delete group"
              onClick={deleteGroup}
              testId="group-delete"
              danger
            />
          </>
        )
      }
    >
      {tasks.length ? (
        <div className="grid gap-2">
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              canEdit={canEdit}
              edit={() => editTask(task.id)}
              remove={() => deleteTask(task)}
            />
          ))}
        </div>
      ) : (
        <EmptyState>No tasks in this group yet.</EmptyState>
      )}
    </Panel>
  );
}

/** One task: its schedule, notes and, for standalone tasks, its rule. */
export function TaskCard({
  task,
  policy,
  canEdit,
  edit,
  remove,
}: {
  task: Task;
  /** The task's own assignment rule; none for grouped tasks. */
  policy?: string | null;
  canEdit: boolean;
  edit: () => void;
  remove: () => void;
}) {
  return (
    <Card
      as="article"
      padding="sm"
      aria-label={task.title}
      // Keyed by title: tests know the titles of the tasks they create.
      testId={`task-card-${task.title}`}
    >
      <CardHeader
        title={<span className="text-xs">{task.title}</span>}
        badges={
          task.weekdays.length === 0 && <Badge tone="amber">Unscheduled</Badge>
        }
        actions={
          canEdit && (
            <>
              <IconButton
                icon="edit"
                label="Edit task"
                onClick={edit}
                testId="task-edit"
              />
              <IconButton
                icon="trash"
                label="Delete task"
                onClick={remove}
                testId="task-delete"
                danger
              />
            </>
          )
        }
      >
        <span className="text-[11px]">{taskSchedule(task)}</span>
        {policy && <span className="text-[11px]">{policy}</span>}
        {task.description && (
          <span className="text-[11px] leading-5">{task.description}</span>
        )}
      </CardHeader>
    </Card>
  );
}
