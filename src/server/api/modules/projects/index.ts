import { Elysia } from "elysia";
import type { DeletedResponse } from "../../../../shared/api/common";
import {
  type ImportedTasksResponse,
  ProjectModel,
  type ProjectResponse,
  type ProjectTaskResponse,
  type TrackerIssuesResponse,
} from "../../../../shared/api/projects";
import { access } from "../../plugins/access";
import {
  deleteProject,
  deleteTask,
  importProjectIssues,
  listProjects,
  lookupIssueFor,
  projectIssues,
  saveProject,
  saveTask,
  syncProjectNow,
} from "./service";

const manage = { admin: "manage projects", feature: "projects" } as const;

function withSettings<T extends { autoImport?: boolean; logWork?: boolean }>(
  body: T,
) {
  return {
    ...body,
    autoImport: body.autoImport ?? false,
    logWork: body.logWork ?? false,
  };
}

export const projects = new Elysia({ prefix: "/api/orgs/:org/projects" })
  .use(access)
  .get("", ({ viewer }) => listProjects(viewer.organizationId, viewer), {
    org: { feature: "projects" },
  })
  .post(
    "",
    async ({ body, viewer }): Promise<ProjectResponse> => ({
      project: await saveProject(
        viewer.organizationId,
        viewer,
        withSettings(body),
        true,
      ),
    }),
    { org: manage, body: ProjectModel.project },
  )
  .put(
    "/:projectId",
    async ({ body, params, viewer }): Promise<ProjectResponse> => ({
      project: await saveProject(
        viewer.organizationId,
        viewer,
        withSettings({ ...body, id: params.projectId }),
        false,
      ),
    }),
    { org: manage, body: ProjectModel.project },
  )
  .delete(
    "/:projectId",
    async ({ params, viewer }): Promise<DeletedResponse> => {
      await deleteProject(viewer.organizationId, viewer, params.projectId);
      return { deleted: true };
    },
    { org: manage },
  )
  .post(
    "/:projectId/tasks",
    async ({ body, params, viewer }): Promise<ProjectTaskResponse> => ({
      task: await saveTask(
        viewer.organizationId,
        viewer,
        params.projectId,
        body,
        true,
      ),
    }),
    { org: manage, body: ProjectModel.task },
  )
  .put(
    "/:projectId/tasks/:taskId",
    async ({ body, params, viewer }): Promise<ProjectTaskResponse> => ({
      task: await saveTask(
        viewer.organizationId,
        viewer,
        params.projectId,
        { ...body, id: params.taskId },
        false,
      ),
    }),
    { org: manage, body: ProjectModel.task },
  )
  .delete(
    "/:projectId/tasks/:taskId",
    async ({ params, viewer }): Promise<DeletedResponse> => {
      await deleteTask(
        viewer.organizationId,
        viewer,
        params.projectId,
        params.taskId,
      );
      return { deleted: true };
    },
    { org: manage },
  )
  .get(
    "/:projectId/issues",
    async ({ params, viewer }): Promise<TrackerIssuesResponse> => ({
      issues: await projectIssues(viewer.organizationId, params.projectId),
    }),
    { org: manage },
  )
  .post(
    "/:projectId/import",
    async ({ body, params, viewer }): Promise<ImportedTasksResponse> => ({
      tasks: await importProjectIssues(
        viewer.organizationId,
        viewer,
        params.projectId,
        body.issues,
      ),
    }),
    { org: manage, body: ProjectModel.import },
  )
  .post(
    "/:projectId/sync",
    ({ params, viewer }) =>
      syncProjectNow(viewer.organizationId, viewer, params.projectId),
    { org: manage },
  )
  .post(
    "/issue-lookup",
    ({ body, viewer }) => lookupIssueFor(viewer.organizationId, body),
    { org: manage, body: ProjectModel.lookup },
  );
