import { Elysia } from "elysia";
import { openFile } from "../../../files";
import { access } from "../../plugins/access";

/** Downloads every uploaded file; uploads go through the records that use them. */
export const files = new Elysia({ prefix: "/api/orgs/:org/files" })
  .use(access)
  .get(
    "/:fileId",
    ({ params, viewer }) =>
      openFile(viewer.organizationId, viewer, params.fileId),
    { org: true },
  );
