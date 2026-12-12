import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { isValidISODate } from "../../../../shared/dates";
import type { Expense, ExpenseStatus, Viewer } from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { db, type Executor } from "../../../db/connection";
import { isUniqueViolation } from "../../../db/organizations";
import { expenses, organizations, teamMembers } from "../../../db/schema";
import { ReportError } from "../../../reports/common";
import {
  financeFormats,
  type ReportFormat,
  renderReport,
} from "../../../reports/expense-report";
import {
  cleanFileName,
  MAX_RECEIPT_BYTES,
  receiptStorage,
  sniffReceiptType,
} from "../../../storage";
import { RequestError } from "../../utils/errors";
import { getFinanceSettings, paymentDetailsByMember } from "../finance/service";
import { actorOf } from "../state/service";

type Row = typeof expenses.$inferSelect;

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

function toExpense(row: Row): Expense {
  return {
    id: row.id,
    memberId: row.memberId,
    date: row.date,
    amountCents: row.amountCents,
    currency: row.currency,
    comment: row.comment,
    status: row.status,
    reviewNote: row.reviewNote,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    receipt:
      row.receiptKey && row.receiptName && row.receiptType && row.receiptSize
        ? {
            name: row.receiptName,
            type: row.receiptType,
            size: row.receiptSize,
          }
        : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function formatMoney(cents: number, currency: string): string {
  return `${currency} ${(cents / 100).toFixed(2)}`;
}

function label(
  expense: Pick<Row, "amountCents" | "currency" | "date">,
  name: string,
) {
  return `expense of ${formatMoney(expense.amountCents, expense.currency)} for ${name} on ${expense.date}`;
}

async function memberName(orgId: string, memberId: string): Promise<string> {
  const [member] = await db
    .select({ name: teamMembers.name })
    .from(teamMembers)
    .where(
      and(eq(teamMembers.id, memberId), eq(teamMembers.organizationId, orgId)),
    );
  if (!member) throw new RequestError(404, "Team member not found.");
  return member.name;
}

async function findRow(orgId: string, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.organizationId, orgId)));
  if (!row) throw new RequestError(404, "Expense not found.");
  return row;
}

/**
 * Re-reads the expense inside a write transaction and locks it, so status checks
 * and the write see the same row even when a review runs at the same time.
 */
async function lockRow(tx: Executor, orgId: string, id: string): Promise<Row> {
  const [row] = await tx
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.organizationId, orgId)))
    .for("update");
  if (!row) throw new RequestError(404, "Expense not found.");
  return row;
}

const inOrg = (orgId: string, id: string) =>
  and(eq(expenses.id, id), eq(expenses.organizationId, orgId));

function canSee(viewer: Viewer, row: Pick<Row, "memberId">): boolean {
  return viewer.isAdmin || row.memberId === viewer.teamMemberId;
}

/**
 * Owners may change an expense until it is reimbursed (changing an approved
 * one asks for approval again); administrators always.
 */
function assertCanChange(viewer: Viewer, row: Row): void {
  if (!canSee(viewer, row)) throw new RequestError(404, "Expense not found.");
  if (!viewer.isAdmin && row.status === "reimbursed")
    throw new RequestError(
      403,
      "Reimbursed expenses can only be changed by an administrator.",
    );
}

/** Owners may withdraw an expense until it is approved; administrators always. */
function assertCanDelete(viewer: Viewer, row: Row): void {
  if (!canSee(viewer, row)) throw new RequestError(404, "Expense not found.");
  if (!viewer.isAdmin && !["pending", "rejected"].includes(row.status))
    throw new RequestError(
      403,
      "Approved expenses can only be removed by an administrator.",
    );
}

/** `currencies` are the organization's, plus the expense's current one when editing. */
function parseFields(form: ExpenseForm, currencies: readonly string[]) {
  if (!isValidISODate(form.date))
    throw new RequestError(400, "Choose a valid date.");
  const amountCents = Math.round(Number(form.amount.replace(",", ".")) * 100);
  if (
    !Number.isInteger(amountCents) ||
    amountCents < 1 ||
    amountCents > 100_000_000
  )
    throw new RequestError(400, "Enter an amount between 0.01 and 1,000,000.");
  if (!currencies.includes(form.currency))
    throw new RequestError(
      400,
      `${form.currency} isn't one of the organization's expense currencies.`,
    );
  const comment = form.comment.trim();
  if (!comment || comment.length > 500)
    throw new RequestError(
      400,
      "Describe the expense in up to 500 characters.",
    );
  return { date: form.date, amountCents, currency: form.currency, comment };
}

interface StoredReceipt {
  receiptKey: string;
  receiptName: string;
  receiptType: string;
  receiptSize: number;
}

/** Validates and uploads a receipt; returns its columns. */
async function storeReceipt(
  orgId: string,
  expenseId: string,
  file: File,
): Promise<StoredReceipt> {
  const storage = receiptStorage();
  if (!storage)
    throw new RequestError(503, "Receipt storage is not configured.");
  if (file.size === 0)
    throw new RequestError(400, "The receipt file is empty.");
  if (file.size > MAX_RECEIPT_BYTES)
    throw new RequestError(413, "Receipts may be at most 10 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = await sniffReceiptType(bytes);
  if (!type)
    throw new RequestError(
      415,
      "Upload the receipt as a PDF, JPEG, PNG, WebP or HEIC file.",
    );
  // The expense ID may come from the client; encode it so it stays one key segment.
  const key = `${orgId}/expenses/${encodeURIComponent(expenseId)}/${crypto.randomUUID()}`;
  await storage.write(key, bytes, { type });
  return {
    receiptKey: key,
    receiptName: cleanFileName(file.name),
    receiptType: type,
    receiptSize: bytes.byteLength,
  };
}

/** Best effort: a leftover object is harmless, a failed request is not. */
async function removeObject(key: string | null): Promise<void> {
  if (!key) return;
  try {
    await receiptStorage()?.delete(key);
  } catch (error) {
    console.error("Unable to delete receipt", key, error);
  }
}

export async function listExpenses(
  orgId: string,
  viewer: Viewer,
  memberId?: string,
): Promise<Expense[]> {
  if (!viewer.isAdmin && memberId && memberId !== viewer.teamMemberId)
    throw new RequestError(
      403,
      "Team members may only see their own expenses.",
    );
  const filter = viewer.isAdmin ? memberId : viewer.teamMemberId;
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
  return rows.map(toExpense);
}

export async function createExpense(
  orgId: string,
  viewer: Viewer,
  form: ExpenseForm,
): Promise<Expense> {
  const memberId = form.memberId ?? viewer.teamMemberId;
  if (!viewer.isAdmin && memberId !== viewer.teamMemberId)
    throw new RequestError(
      403,
      "Team members may only submit their own expenses.",
    );
  const name = await memberName(orgId, memberId);
  const fields = parseFields(form, viewer.organizationCurrencies);
  const id = form.id ?? `expense-${crypto.randomUUID()}`;
  // Expense IDs may come from the client and are unique across organizations.
  // Checked before the receipt upload; the insert's unique key covers races.
  if (form.id && (await expenseIdTaken(form.id))) throw idInUse();
  const receipt = form.receipt
    ? await storeReceipt(orgId, id, form.receipt)
    : null;
  try {
    const row = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(expenses)
        .values({
          id,
          organizationId: orgId,
          memberId,
          ...fields,
          ...receipt,
        })
        .returning();
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "expense.created",
          entityType: "expense",
          entityId: id,
          summary: `Submitted an ${label(inserted, name)}`,
          changes: {
            after: { ...fields, receipt: receipt?.receiptName ?? null },
          },
        },
      ]);
      return inserted;
    });
    return toExpense(row);
  } catch (error) {
    await removeObject(receipt?.receiptKey ?? null);
    throw isUniqueViolation(error) ? idInUse() : error;
  }
}

async function expenseIdTaken(id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: expenses.id })
    .from(expenses)
    .where(eq(expenses.id, id));
  return Boolean(row);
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
  // Fail fast before uploading; the check is repeated on the locked row below.
  const existing = await findRow(orgId, id);
  assertCanChange(viewer, existing);
  // A currency the organization no longer offers stays valid for old expenses.
  const fields = parseFields(form, [
    ...viewer.organizationCurrencies,
    existing.currency,
  ]);
  const name = await memberName(orgId, existing.memberId);
  const receipt = form.receipt
    ? await storeReceipt(orgId, id, form.receipt)
    : null;
  const dropReceipt = Boolean(receipt) || form.removeReceipt === "true";
  try {
    const { row, previous } = await db.transaction(async (tx) => {
      const previous = await lockRow(tx, orgId, id);
      assertCanChange(viewer, previous);
      // An owner's edit sends a rejected expense back for review, and so does
      // a real change to an approved one.
      const changed =
        Boolean(receipt) ||
        (dropReceipt && previous.receiptKey !== null) ||
        fields.date !== previous.date ||
        fields.amountCents !== previous.amountCents ||
        fields.currency !== previous.currency ||
        fields.comment !== previous.comment;
      const resubmit =
        !viewer.isAdmin &&
        (previous.status === "rejected" ||
          (previous.status === "approved" && changed));
      const [updated] = await tx
        .update(expenses)
        .set({
          ...fields,
          ...(dropReceipt
            ? {
                receiptKey: null,
                receiptName: null,
                receiptType: null,
                receiptSize: null,
              }
            : {}),
          ...receipt,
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
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const field of [
        "date",
        "amountCents",
        "currency",
        "comment",
      ] as const)
        if (previous[field] !== updated[field])
          changes[field] = { from: previous[field], to: updated[field] };
      if (previous.receiptKey !== updated.receiptKey)
        changes.receipt = {
          from: previous.receiptName,
          to: updated.receiptName,
        };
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
      return { row: updated, previous };
    });
    if (dropReceipt) await removeObject(previous.receiptKey);
    return toExpense(row);
  } catch (error) {
    await removeObject(receipt?.receiptKey ?? null);
    throw error;
  }
}

export async function deleteExpense(
  orgId: string,
  viewer: Viewer,
  id: string,
): Promise<void> {
  const existing = await findRow(orgId, id);
  assertCanDelete(viewer, existing);
  const name = await memberName(orgId, existing.memberId);
  const removed = await db.transaction(async (tx) => {
    const locked = await lockRow(tx, orgId, id);
    assertCanDelete(viewer, locked);
    await tx.delete(expenses).where(inOrg(orgId, id));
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
            receipt: locked.receiptName,
          },
        },
      },
    ]);
    return locked;
  });
  await removeObject(removed.receiptKey);
}

const reviewVerbs: Record<ExpenseStatus, string> = {
  pending: "Reset to pending",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Marked as reimbursed",
};

/**
 * The review steps an expense may take: pending → approved or rejected,
 * approved → reimbursed, a rejection can be reconsidered, and any decision can
 * be reset to pending. Repeating the current status (e.g. to change the
 * rejection reason) is allowed.
 */
const reviewSteps: Record<ExpenseStatus, ExpenseStatus[]> = {
  pending: ["approved", "rejected"],
  approved: ["reimbursed", "rejected", "pending"],
  rejected: ["approved", "pending"],
  reimbursed: ["pending"],
};

function assertTransition(from: ExpenseStatus, to: ExpenseStatus) {
  if (from !== to && !reviewSteps[from].includes(to))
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
  const existing = await findRow(orgId, id);
  const note = review.note.trim();
  if (review.status === "rejected" && !note)
    throw new RequestError(400, "Say why the expense is rejected.");
  assertTransition(existing.status, review.status);
  const name = await memberName(orgId, existing.memberId);
  const row = await db.transaction(async (tx) => {
    const current = await lockRow(tx, orgId, id);
    assertTransition(current.status, review.status);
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
    return updated;
  });
  return toExpense(row);
}

/** The receipt file, for the expense's owner and administrators. */
export async function openReceipt(
  orgId: string,
  viewer: Viewer,
  id: string,
): Promise<Response> {
  const row = await findRow(orgId, id);
  if (!canSee(viewer, row)) throw new RequestError(404, "Expense not found.");
  const storage = receiptStorage();
  if (!row.receiptKey || !row.receiptType || !row.receiptName)
    throw new RequestError(404, "This expense has no receipt.");
  if (!storage)
    throw new RequestError(503, "Receipt storage is not configured.");
  const file = storage.file(row.receiptKey);
  // Stream through the API: returning the S3 file itself would redirect the
  // browser to a presigned storage URL.
  return new Response(file.stream(), {
    headers: {
      "Content-Type": row.receiptType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.receiptName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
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
  if (
    !viewer.isAdmin &&
    query.memberId &&
    query.memberId !== viewer.teamMemberId
  )
    throw new RequestError(
      403,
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
  const memberId = viewer.isAdmin ? query.memberId : viewer.teamMemberId;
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
      receipt: row.receiptName,
      reviewer: row.reviewedBy ? (members.get(row.reviewedBy) ?? null) : null,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewNote: row.reviewNote,
    })),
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
    headers: {
      "Content-Type": rendered.type,
      "Content-Disposition": `attachment; filename="${rendered.fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
