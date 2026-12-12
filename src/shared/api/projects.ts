import { type Static, Type } from "@sinclair/typebox";
import {
  type IssueDetails,
  type IssueLink,
  issueProviderValues,
  type Project,
  type ProjectTask,
  type TrackerIssue,
} from "../types";
import { id, nullable, oneOf } from "./primitives";

const issueReference = Type.String({ maxLength: 500 });

/** Request schemas of `/api/orgs/:org/projects`. */
export const ProjectModel = {
  project: Type.Object({
    id,
    name: Type.String({ minLength: 1, maxLength: 100 }),
    client: Type.String({ maxLength: 100 }),
    description: Type.String({ maxLength: 1000 }),
    archived: Type.Boolean(),
    autoImport: Type.Optional(Type.Boolean()),
    logWork: Type.Optional(Type.Boolean()),
    issueSource: nullable(
      Type.Object({
        provider: oneOf(issueProviderValues),
        project: Type.String({ minLength: 1, maxLength: 201 }),
        baseUrl: nullable(Type.String({ maxLength: 200 })),
      }),
    ),
  }),
  /** `issue` is a URL or reference, read with `parseIssueReference`; empty for none. */
  task: Type.Object({
    id,
    name: Type.String({ minLength: 1, maxLength: 200 }),
    done: Type.Boolean(),
    issue: issueReference,
  }),
  lookup: Type.Object({ projectId: Type.Optional(id), issue: issueReference }),
  import: Type.Object({
    issues: Type.Array(issueReference, { minItems: 1, maxItems: 100 }),
  }),
} as const;

export type ProjectTaskInput = Static<typeof ProjectModel.task>;
export type IssueLookupInput = Static<typeof ProjectModel.lookup>;

export interface ProjectResponse {
  project: Project;
}

export interface ProjectTaskResponse {
  task: ProjectTask;
}

/** `GET /projects/:projectId/issues`: the tracker's open issues. */
export interface TrackerIssuesResponse {
  issues: TrackerIssue[];
}

/** `POST /projects/:projectId/import` */
export interface ImportedTasksResponse {
  tasks: ProjectTask[];
}

/** `POST /projects/issue-lookup`; `details` is null when the tracker doesn't answer. */
export interface IssueLookupResponse {
  issue: IssueLink;
  details: IssueDetails | null;
}
