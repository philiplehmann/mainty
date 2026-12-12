import { t } from "elysia";
import { issueProviderValues } from "../../../../shared/types";
import { id, oneOf } from "../../utils/schema";

const issueReference = t.String({ maxLength: 500 });

export const ProjectModel = {
  project: t.Object({
    id,
    name: t.String({ minLength: 1, maxLength: 100 }),
    client: t.String({ maxLength: 100 }),
    description: t.String({ maxLength: 1000 }),
    archived: t.Boolean(),
    autoImport: t.Optional(t.Boolean()),
    logWork: t.Optional(t.Boolean()),
    issueSource: t.Union([
      t.Object({
        provider: oneOf(issueProviderValues),
        project: t.String({ minLength: 1, maxLength: 201 }),
        baseUrl: t.Union([t.String({ maxLength: 200 }), t.Null()]),
      }),
      t.Null(),
    ]),
  }),
  /** `issue` is a URL or reference, read with `parseIssueReference`; empty for none. */
  task: t.Object({
    id,
    name: t.String({ minLength: 1, maxLength: 200 }),
    done: t.Boolean(),
    issue: issueReference,
  }),
  lookup: t.Object({ projectId: t.Optional(id), issue: issueReference }),
  import: t.Object({
    issues: t.Array(issueReference, { minItems: 1, maxItems: 100 }),
  }),
} as const;
