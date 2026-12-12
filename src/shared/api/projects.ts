import { Type } from "@sinclair/typebox";
import { issueProviderValues } from "../types";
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
