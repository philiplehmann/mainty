import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { parseAmountCents } from "../../../../shared/currency";
import { isValidISODate } from "../../../../shared/dates";
import {
  canChangeExpense,
  canRemoveExpense,
  canReviewTo,
  financeFormats,
  type ReportFormat,
} from "../../../../shared/expenses";
import type { Expense, ExpenseStatus, Viewer } from "../../../../shared/types";
import { fieldChanges } from "../../../audit-diff";
import { actorOf, recordAudit } from "../../../db/audit";
import { db, isUniqueViolation } from "../../../db/connection";
import { idTaken } from "../../../db/ids";
import { expenses, organizations, teamMembers } from "../../../db/schema";
import {
  changeFiles,
  checkUpload,
  describeFiles,
  fileHeaders,
  releaseFiles,
  removeObjects,
  storeUpload,
} from "../../../files";
import { ReportError } from "../../../reports/common";
import { renderReport } from "../../../reports/expense-report";
import { RequestError } from "../../utils/errors";
import { listedMemberId } from "../../utils/permissions";
import { getFinanceSettings, paymentDetailsByMember } from "../finance/service";
import { offsetRepayments, owedBack, repaymentLines } from "./requests";
import {
  canSee,
  findRow,
  hasRepayments,
  inOrg,
  label,
  lockRow,
  memberName,
  oneWithExtras,
  type Row,
  withExtras,
} from "./rows";

export interface ExpenseForm {
  id?: string;
  memberId?: string;
  date: string;
  amount: string;
  currency: string;
  comment: string;
  removeReceipt?: "true" | "false";
  receipt?: File;
}

/** See `canChangeExpense`; others' expenses look like they don't exist. */
function assertCanChange(viewer: Viewer, row: Row): void {
  if (!canSee(viewer, row)) throw new RequestError(404, "Expense not found.");
  if (!canChangeExpense(viewer, row))
    throw new RequestError(
      403,
      "Reimbursed expenses can only be changed by an administrator.",
    );
}

/** See `canRemoveExpense`; others' expenses look like they don't exist. */
function assertCanDelete(viewer: Viewer, row: Row): void {
  if (!canSee(viewer, row)) throw new RequestError(404, "Expense not found.");
  if (!canRemoveExpense(viewer, row))
    throw new RequestError(
      403,
      "Approved expenses can only be removed by an administrator.",
    );
}

/** The form's fields, checked and trimmed; the currency is checked separately. */
function parseFields(form: ExpenseForm) {
  if (!isValidISODate(form.date))
    throw new RequestError(400, "Choose a valid date.");
  const amountCents = parseAmountCents(form.amount);
  if (
    !Number.isInteger(amountCents) ||
    amountCents < 1 ||
    amountCents > 100_000_000
  )
    throw new RequestError(400, "Enter an amount between 0.01 and 1,000,000.");
  const comment = form.comment.trim();
  if (!comment || comment.length > 500)
    throw new RequestError(
      400,
      "Describe the expense in up to 500 characters.",
    );
  return { date: form.date, amountCents, currency: form.currency, comment };
}

/** `currencies` are the organization's, plus the expense's current one when editing. */
function assertCurrency(currency: string, currencies: readonly string[]) {
  if (!currencies.includes(currency))
    throw new RequestError(
      400,
      `${currency} isn't one of the organization's expense currencies.`,
    );
}

export async function listExpenses(
  orgId: string,
  viewer: Viewer,
  memberId?: string,
): Promise<Expense[]> {
  const filter = listedMemberId(
    viewer,
    memberId,
    "Team members may only see their own expenses.",
  );
  const rows = await db
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, orgId),
        filter ? eq(expenses.memberId, filter) : undefined,
      ),
    )
    .orderBy(desc(expenses.date), desc(expenses.createdAt));
  return withExtras(db, rows);
}

export async function createExpense(
  orgId: string,
  viewer: Viewer,
  form: ExpenseForm,
): Promise<Expense> {
  // The route refuses team members naming someone else.
  const memberId = form.memberId ?? viewer.teamMemberId;
  const fields = parseFields(form);
  assertCurrency(fields.currency, viewer.organizationCurrencies);
  const checked = form.receipt
    ? await checkUpload("receipt", form.receipt)
    : null;
  const name = await memberName(orgId, memberId);
  const id = form.id ?? `expense-${crypto.randomUUID()}`;
  // Expense IDs may come from the client and are unique across organizations.
  // Checked before the receipt upload; the insert's unique key covers races.
  if (form.id && (await idTaken(db, expenses, form.id))) throw idInUse();
  const receipt = checked ? await storeUpload(orgId, checked, memberId) : null;
  // changeFiles removes the upload again if the insert fails.
  return changeFiles([receipt], async (tx) => {
    const [inserted] = await tx
      .insert(expenses)
      .values({
        id,
        organizationId: orgId,
        memberId,
        ...fields,
        receiptFileId: receipt?.id ?? null,
      })
      .returning();
    if (!inserted) throw new Error("Expected the new expense.");
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "expense.created",
        entityType: "expense",
        entityId: id,
        summary: `Submitted an ${label(inserted, name)}`,
        changes: {
          after: { ...fields, receipt: receipt?.name ?? null },
        },
      },
    ]);
    return { result: await oneWithExtras(tx, inserted) };
  }).catch((error: unknown) => {
    throw isUniqueViolation(error) ? idInUse() : error;
  });
}

function idInUse() {
  return new RequestError(409, "This expense ID is already in use.");
}

export async function updateExpense(
  orgId: string,
  viewer: Viewer,
  id: string,
  form: ExpenseForm,
): Promise<Expense> {
  const fields = parseFields(form);
  const checked = form.receipt
    ? await checkUpload("receipt", form.receipt)
    : null;
  // Fail fast before uploading; the check is repeated on the locked row below.
  const existing = await findRow(orgId, id);
  assertCanChange(viewer, existing);
  // A currency the organization no longer offers stays valid for old expenses.
  assertCurrency(fields.currency, [
    ...viewer.organizationCurrencies,
    existing.currency,
  ]);
  const name = await memberName(orgId, existing.memberId);
  const receipt = checked
    ? await storeUpload(orgId, checked, existing.memberId)
    : null;
  const dropReceipt = Boolean(receipt) || form.removeReceipt === "true";
  return changeFiles([receipt], async (tx) => {
    const previous = await lockRow(tx, orgId, id);
    assertCanChange(viewer, previous);
    // An owner's edit sends a rejected expense back for review, and so does
    // a real change to an approved one.
    const changed =
      Boolean(receipt) ||
      (dropReceipt && previous.receiptFileId !== null) ||
      fields.date !== previous.date ||
      fields.amountCents !== previous.amountCents ||
      fields.currency !== previous.currency ||
      fields.comment !== previous.comment;
    const resubmit =
      !viewer.isAdmin &&
      (previous.status === "rejected" ||
        (previous.status === "approved" && changed));
    // Repayments are measured against the amount paid out.
    if (
      (fields.amountCents !== previous.amountCents ||
        fields.currency !== previous.currency) &&
      (await hasRepayments(tx, id))
    )
      throw new RequestError(
        409,
        "Money is owed back on this expense, so its amount and currency can't change.",
      );
    const [updated] = await tx
      .update(expenses)
      .set({
        ...fields,
        ...(dropReceipt ? { receiptFileId: receipt?.id ?? null } : {}),
        ...(resubmit
          ? {
              status: "pending" as const,
              reviewNote: "",
              reviewedBy: null,
              reviewedAt: null,
              submittedAt: new Date(),
            }
          : {}),
      })
      .where(inOrg(orgId, id))
      .returning();
    if (!updated) throw new RequestError(404, "Expense not found.");
    const changes = fieldChanges(previous, updated, [
      "date",
      "amountCents",
      "currency",
      "comment",
    ]);
    if (previous.receiptFileId !== updated.receiptFileId) {
      const names = await describeFiles(tx, [previous.receiptFileId]);
      changes.receipt = {
        from: names.get(previous.receiptFileId ?? "")?.name ?? null,
        to: receipt?.name ?? null,
      };
    }
    if (previous.status !== updated.status)
      changes.status = { from: previous.status, to: updated.status };
    if (Object.keys(changes).length)
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "expense.updated",
          entityType: "expense",
          entityId: id,
          summary: `Changed the ${label(updated, name)}`,
          changes,
        },
      ]);
    return {
      result: await oneWithExtras(tx, updated),
      // A replaced or removed receipt's file is deleted once this commits.
      release:
        previous.receiptFileId !== updated.receiptFileId
          ? [previous.receiptFileId]
          : [],
    };
  });
}

export async function deleteExpense(
  orgId: string,
  viewer: Viewer,
  id: string,
): Promise<void> {
  const existing = await findRow(orgId, id);
  assertCanDelete(viewer, existing);
  const name = await memberName(orgId, existing.memberId);
  let removedKeys: string[] = [];
  await db.transaction(async (tx) => {
    const locked = await lockRow(tx, orgId, id);
    assertCanDelete(viewer, locked);
    if (await hasRepayments(tx, id))
      throw new RequestError(
        409,
        "Money is owed back on this expense, so it stays on record.",
      );
    const receiptName =
      (await describeFiles(tx, [locked.receiptFileId])).get(
        locked.receiptFileId ?? "",
      )?.name ?? null;
    await tx.delete(expenses).where(inOrg(orgId, id));
    removedKeys = await releaseFiles(tx, [locked.receiptFileId]);
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "expense.deleted",
        entityType: "expense",
        entityId: id,
        summary: `Removed the ${label(locked, name)}`,
        changes: {
          before: {
            date: locked.date,
            amountCents: locked.amountCents,
            currency: locked.currency,
            comment: locked.comment,
            status: locked.status,
            receipt: receiptName,
          },
        },
      },
    ]);
  });
  await removeObjects(removedKeys);
}

const reviewVerbs: Record<ExpenseStatus, string> = {
  pending: "Reset to pending",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Marked as reimbursed",
};

/**
 * See `canReviewTo`. Repeating the current status (e.g. to change the
 * rejection reason) is allowed.
 */
function assertTransition(from: ExpenseStatus, to: ExpenseStatus) {
  if (from !== to && !canReviewTo(from, to))
    throw new RequestError(
      409,
      to === "reimbursed"
        ? "Only approved expenses can be marked reimbursed."
        : `A ${from} expense can't be marked ${to}.`,
    );
}

export async function reviewExpense(
  orgId: string,
  viewer: Viewer,
  id: string,
  review: { status: ExpenseStatus; note: string },
): Promise<Expense> {
  const note = review.note.trim();
  if (review.status === "rejected" && !note)
    throw new RequestError(400, "Say why the expense is rejected.");
  const existing = await findRow(orgId, id);
  assertTransition(existing.status, review.status);
  const name = await memberName(orgId, existing.memberId);
  const row = await db.transaction(async (tx) => {
    const current = await lockRow(tx, orgId, id);
    assertTransition(current.status, review.status);
    if (
      current.status === "reimbursed" &&
      review.status !== "reimbursed" &&
      (await hasRepayments(tx, id))
    )
      throw new RequestError(
        409,
        "Money is owed back on this expense, so it stays reimbursed.",
      );
    const reviewed = review.status !== "pending";
    const [updated] = await tx
      .update(expenses)
      .set({
        status: review.status,
        reviewNote: note,
        reviewedBy: reviewed ? viewer.teamMemberId : null,
        reviewedAt: reviewed ? new Date() : null,
        // Reopening puts the expense back in the approvers' notifications.
        ...(!reviewed && current.status !== "pending"
          ? { submittedAt: new Date() }
          : {}),
      })
      .where(inOrg(orgId, id))
      .returning();
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: `expense.${review.status}`,
        entityType: "expense",
        entityId: id,
        summary: `${reviewVerbs[review.status]} the ${label(current, name)}${note ? `: ${note}` : ""}`,
        changes: {
          status: { from: current.status, to: review.status },
          ...(note !== current.reviewNote
            ? { reviewNote: { from: current.reviewNote, to: note } }
            : {}),
        },
      },
    ]);
    // Paying it out settles what the person owes back in that currency.
    if (review.status === "reimbursed" && current.status !== "reimbursed")
      await offsetRepayments(tx, orgId, viewer, updated);
    return oneWithExtras(tx, updated);
  });
  return row;
}

export interface ReportQuery {
  format: ReportFormat;
  from?: string;
  to?: string;
  status?: ExpenseStatus;
  memberId?: string;
  /** Requested execution date for payment files; defaults to today. */
  executionDate?: string;
}

/**
 * A downloadable report of the expenses the viewer may see, oldest first.
 * Team members always get only their own expenses.
 */
export async function expenseReport(
  orgId: string,
  viewer: Viewer,
  query: ReportQuery,
): Promise<Response> {
  const memberId = listedMemberId(
    viewer,
    query.memberId,
    "Team members may only see their own expenses.",
  );
  const finance = financeFormats.has(query.format);
  if (finance && !viewer.isAdmin)
    throw new RequestError(
      403,
      "Only organization administrators may export payment and accounting files.",
    );
  for (const value of [query.from, query.to, query.executionDate])
    if (value && !isValidISODate(value))
      throw new RequestError(400, "Choose a valid date.");
  if (query.from && query.to && query.from > query.to)
    throw new RequestError(
      400,
      "The start date must not be after the end date.",
    );
  const [organization] = await db
    .select({ name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  const members = new Map(
    (
      await db
        .select({ id: teamMembers.id, name: teamMembers.name })
        .from(teamMembers)
        .where(eq(teamMembers.organizationId, orgId))
    ).map((member) => [member.id, member.name]),
  );
  if (memberId && !members.has(memberId))
    throw new RequestError(404, "Team member not found.");
  const rows = await db
    .select()
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, orgId),
        memberId ? eq(expenses.memberId, memberId) : undefined,
        query.status ? eq(expenses.status, query.status) : undefined,
        query.from ? gte(expenses.date, query.from) : undefined,
        query.to ? lte(expenses.date, query.to) : undefined,
      ),
    )
    .orderBy(asc(expenses.date), asc(expenses.createdAt));
  const receipts = await describeFiles(
    db,
    rows.map((row) => row.receiptFileId),
  );
  const generatedAt = new Date();
  const report = {
    organization: organization?.name ?? "",
    organizationId: organization?.slug ?? orgId,
    generatedAt,
    from: query.from,
    to: query.to,
    status: query.status,
    member: memberId ? members.get(memberId) : undefined,
    lines: rows.map((row) => ({
      id: row.id,
      date: row.date,
      memberId: row.memberId,
      member: members.get(row.memberId) ?? "",
      comment: row.comment,
      amountCents: row.amountCents,
      currency: row.currency,
      status: row.status,
      receipt: receipts.get(row.receiptFileId ?? "")?.name ?? null,
      reviewer: row.reviewedBy ? (members.get(row.reviewedBy) ?? null) : null,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNote: row.reviewNote,
    })),
    // Accepted corrections to reimbursed expenses, booked when accepted.
    repayments:
      !query.status || query.status === "reimbursed"
        ? await repaymentLines(orgId, members, {
            memberId,
            from: query.from,
            to: query.to,
          })
        : [],
  };
  let rendered: ReturnType<typeof renderReport>;
  try {
    rendered = renderReport(
      report,
      query.format,
      finance
        ? {
            settings: await getFinanceSettings(orgId),
            payees: await paymentDetailsByMember(orgId),
            owedBack: await owedBack(orgId),
            executionDate:
              query.executionDate ?? generatedAt.toISOString().slice(0, 10),
          }
        : undefined,
    );
  } catch (error) {
    if (error instanceof ReportError)
      throw new RequestError(400, error.message);
    throw error;
  }
  return new Response(rendered.body, {
    headers: fileHeaders(rendered.type, "private, no-store", {
      disposition: `attachment; filename="${rendered.fileName}"`,
    }),
  });
}
