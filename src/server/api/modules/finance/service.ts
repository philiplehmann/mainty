import { and, eq } from "drizzle-orm";
import {
  BIC_PATTERN,
  isQrIban,
  isValidIban,
  maskIban,
  normalizeIban,
} from "../../../../shared/iban";
import type {
  FinanceSettings,
  PaymentDetails,
  Viewer,
} from "../../../../shared/types";
import { recordAudit } from "../../../db/audit";
import { db } from "../../../db/connection";
import {
  memberPaymentDetails,
  organizationFinance,
  teamMembers,
} from "../../../db/schema";
import { RequestError } from "../../utils/errors";
import { actorOf } from "../state/service";

const defaults: FinanceSettings = {
  iban: null,
  bic: null,
  expenseAccount: null,
  payableAccount: null,
  datevConsultant: null,
  datevClient: null,
  fiscalYearStartMonth: 1,
  accountLength: 4,
};

/** Empty or whitespace-only text becomes null. */
function clean(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function parseIban(value: string, owner: string): string {
  const iban = normalizeIban(value);
  if (!isValidIban(iban))
    throw new RequestError(400, `Enter a valid IBAN for ${owner}.`);
  if (isQrIban(iban))
    throw new RequestError(
      400,
      "A QR-IBAN only takes QR-bill payments; enter the ordinary IBAN of the account.",
    );
  return iban;
}

function parseBic(value: string | null): string | null {
  const bic = clean(value)?.toUpperCase() ?? null;
  if (bic && !BIC_PATTERN.test(bic))
    throw new RequestError(400, "Enter a valid BIC with 8 or 11 characters.");
  return bic;
}

function parseAccount(value: string | null, label: string): string | null {
  const account = clean(value);
  if (account && !/^[A-Za-z0-9.-]{1,20}$/.test(account))
    throw new RequestError(
      400,
      `The ${label} may contain letters, digits, "." and "-" only.`,
    );
  return account;
}

/** Hides most of an IBAN before it reaches the audit log. */
function forAudit<T extends { iban: string | null }>(value: T) {
  return { ...value, iban: value.iban ? maskIban(value.iban) : null };
}

export async function getFinanceSettings(
  orgId: string,
): Promise<FinanceSettings> {
  const [row] = await db
    .select()
    .from(organizationFinance)
    .where(eq(organizationFinance.organizationId, orgId));
  if (!row) return defaults;
  const { organizationId: _, updatedAt: __, ...settings } = row;
  return settings;
}

export async function saveFinanceSettings(
  orgId: string,
  viewer: Viewer,
  input: FinanceSettings,
): Promise<FinanceSettings> {
  const iban = clean(input.iban);
  const settings: FinanceSettings = {
    iban: iban ? parseIban(iban, "the organization's account") : null,
    bic: parseBic(input.bic),
    expenseAccount: parseAccount(input.expenseAccount, "expense account"),
    payableAccount: parseAccount(input.payableAccount, "payable account"),
    datevConsultant: input.datevConsultant,
    datevClient: input.datevClient,
    fiscalYearStartMonth: input.fiscalYearStartMonth,
    accountLength: input.accountLength,
  };
  const before = await getFinanceSettings(orgId);
  await db.transaction(async (tx) => {
    await tx
      .insert(organizationFinance)
      .values({ organizationId: orgId, ...settings })
      .onConflictDoUpdate({
        target: organizationFinance.organizationId,
        set: { ...settings, updatedAt: new Date() },
      });
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const masked = { before: forAudit(before), after: forAudit(settings) };
    for (const key of Object.keys(settings) as (keyof FinanceSettings)[])
      if (before[key] !== settings[key])
        changes[key] = { from: masked.before[key], to: masked.after[key] };
    if (Object.keys(changes).length)
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "finance.updated",
          entityType: "organization",
          entityId: orgId,
          summary: "Changed the bank account and bookkeeping settings",
          changes,
        },
      ]);
  });
  return settings;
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

/** Bank details are private to the member and the administrators. */
function assertCanAccess(viewer: Viewer, memberId: string): void {
  if (!viewer.isAdmin && memberId !== viewer.teamMemberId)
    throw new RequestError(
      403,
      "Team members may only see and change their own bank details.",
    );
}

function toDetails(
  row: typeof memberPaymentDetails.$inferSelect,
): PaymentDetails {
  return {
    iban: row.iban,
    bic: row.bic,
    street: row.street,
    postalCode: row.postalCode,
    town: row.town,
    country: row.country,
  };
}

export async function getPaymentDetails(
  orgId: string,
  viewer: Viewer,
  memberId: string,
): Promise<PaymentDetails | null> {
  assertCanAccess(viewer, memberId);
  await memberName(orgId, memberId);
  const [row] = await db
    .select()
    .from(memberPaymentDetails)
    .where(
      and(
        eq(memberPaymentDetails.memberId, memberId),
        eq(memberPaymentDetails.organizationId, orgId),
      ),
    );
  return row ? toDetails(row) : null;
}

/** Payment details of every member who has them, for payment files. */
export async function paymentDetailsByMember(
  orgId: string,
): Promise<Map<string, PaymentDetails>> {
  const rows = await db
    .select()
    .from(memberPaymentDetails)
    .where(eq(memberPaymentDetails.organizationId, orgId));
  return new Map(rows.map((row) => [row.memberId, toDetails(row)]));
}

export async function savePaymentDetails(
  orgId: string,
  viewer: Viewer,
  memberId: string,
  input: PaymentDetails,
): Promise<PaymentDetails> {
  assertCanAccess(viewer, memberId);
  const name = await memberName(orgId, memberId);
  const town = input.town.trim();
  if (!town)
    throw new RequestError(
      400,
      "Enter the town: Swiss payment files require it from November 2026.",
    );
  const details: PaymentDetails = {
    iban: parseIban(input.iban, name),
    bic: parseBic(input.bic),
    street: clean(input.street),
    postalCode: clean(input.postalCode),
    town,
    country: input.country.toUpperCase(),
  };
  const before = await getPaymentDetails(orgId, viewer, memberId);
  await db.transaction(async (tx) => {
    await tx
      .insert(memberPaymentDetails)
      .values({ memberId, organizationId: orgId, ...details })
      .onConflictDoUpdate({
        target: memberPaymentDetails.memberId,
        set: { ...details, updatedAt: new Date() },
      });
    await recordAudit(tx, orgId, actorOf(viewer), [
      {
        action: "member.payment_details_updated",
        entityType: "member",
        entityId: memberId,
        summary: `Changed the bank details of ${name}`,
        changes: {
          before: before ? forAudit(before) : null,
          after: forAudit(details),
        },
      },
    ]);
  });
  return details;
}

export async function deletePaymentDetails(
  orgId: string,
  viewer: Viewer,
  memberId: string,
): Promise<void> {
  assertCanAccess(viewer, memberId);
  const name = await memberName(orgId, memberId);
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(memberPaymentDetails)
      .where(
        and(
          eq(memberPaymentDetails.memberId, memberId),
          eq(memberPaymentDetails.organizationId, orgId),
        ),
      )
      .returning();
    if (removed.length)
      await recordAudit(tx, orgId, actorOf(viewer), [
        {
          action: "member.payment_details_removed",
          entityType: "member",
          entityId: memberId,
          summary: `Removed the bank details of ${name}`,
          changes: { before: forAudit(toDetails(removed[0])) },
        },
      ]);
  });
}
