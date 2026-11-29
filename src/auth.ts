import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { sso } from "@better-auth/sso";
import { betterAuth } from "better-auth";
import { and, eq, ilike, isNull } from "drizzle-orm";
import { authSchema } from "./db/auth-schema";
import { db } from "./db/client";
import * as appSchema from "./db/schema";
import { teamMembers } from "./db/schema";

const providerId = process.env.OIDC_PROVIDER_ID ?? "maintenance-oidc";
const oidcClientId = process.env.OIDC_CLIENT_ID;
const oidcClientSecret = process.env.OIDC_CLIENT_SECRET;
const oidcIssuer = process.env.OIDC_ISSUER;
const oidcDiscoveryUrl = process.env.OIDC_DISCOVERY_URL;
const oidcDomain = process.env.OIDC_DOMAIN?.toLowerCase();
const adminEmails = new Set(
	(process.env.ADMIN_EMAILS ?? "")
		.split(",")
		.map((email) => email.trim().toLowerCase())
		.filter(Boolean),
);

if (
	!process.env.BETTER_AUTH_SECRET ||
	process.env.BETTER_AUTH_SECRET.length < 32
) {
	throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
}

const oidcConfigured = Boolean(
	oidcClientId && oidcClientSecret && oidcIssuer && oidcDomain,
);

export const auth = betterAuth({
	baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
	secret: process.env.BETTER_AUTH_SECRET,
	// E2E runs sign in many times from one client; the shared bucket would throttle them.
	rateLimit: { enabled: process.env.PLAYWRIGHT_TEST !== "1" },
	database: drizzleAdapter(db, {
		provider: "pg",
		schema: { ...appSchema, ...authSchema },
		transaction: true,
	}),
	trustedOrigins: [
		process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
		...(oidcIssuer ? [new URL(oidcIssuer).origin] : []),
		...(oidcDiscoveryUrl ? [new URL(oidcDiscoveryUrl).origin] : []),
		...(oidcDiscoveryUrl ? [new URL(oidcDiscoveryUrl).origin] : []),
		...(oidcDiscoveryUrl ? [new URL(oidcDiscoveryUrl).origin] : []),
	],
	account: {
		accountLinking: {
			enabled: true,
			disableImplicitLinking: true,
			trustedProviders: [providerId],
			allowDifferentEmails: false,
		},
	},
	plugins: [
		sso({
			defaultSSO:
				oidcConfigured &&
				oidcClientId &&
				oidcClientSecret &&
				oidcIssuer &&
				oidcDomain
					? [
							{
								providerId,
								domain: oidcDomain,
								oidcConfig: {
									issuer: oidcIssuer,
									discoveryEndpoint: `${(oidcDiscoveryUrl ?? oidcIssuer).replace(/\/$/, "")}/.well-known/openid-configuration`,
									clientId: oidcClientId,
									clientSecret: oidcClientSecret,
									pkce: true,
									scopes: ["openid", "email", "profile"],
								},
							},
						]
					: [],
			disableImplicitSignUp: true,
			trustEmailVerified: true,
			async resolveUser(input, { database }) {
				try {
					const verifiedEmailClaim =
						input.protocol === "oidc" &&
						input.verifiedIdTokenClaims.email_verified === true &&
						typeof input.verifiedIdTokenClaims.email === "string"
							? input.verifiedIdTokenClaims.email.trim().toLowerCase()
							: null;
					const verifiedEmail =
						verifiedEmailClaim ??
						(input.protocol === "oidc" &&
						input.providerUser.emailVerified &&
						input.providerUser.email.trim().length > 0
							? input.providerUser.email.trim().toLowerCase()
							: null);
					if (
						input.protocol !== "oidc" ||
						input.providerId !== providerId ||
						(oidcIssuer &&
							input.accountKey.issuer.replace(/\/$/, "") !==
								oidcIssuer.replace(/\/$/, "")) ||
						!verifiedEmail
					) {
						return {
							action: "reject",
							code: "VERIFIED_EMAIL_REQUIRED",
							message: "Sign in requires a verified OIDC email address.",
						};
					}
					if (input.providerUser.email.trim().toLowerCase() !== verifiedEmail) {
						return {
							action: "reject",
							code: "OIDC_EMAIL_MISMATCH",
							message:
								"The verified identity email did not match the provider profile email.",
						};
					}
					const email = verifiedEmail;
					if (oidcDomain && email.split("@").at(-1) !== oidcDomain) {
						return {
							action: "reject",
							code: "EMAIL_DOMAIN_NOT_ALLOWED",
							message: "Sign in with an organization email address.",
						};
					}
					if (adminEmails.has(email)) {
						const existingAdmin = await database.findOne<{ id: string }>({
							model: "user",
							where: [{ field: "email", value: email, mode: "insensitive" }],
							select: ["id"],
						});
						return existingAdmin
							? {
									action: "link",
									userId: existingAdmin.id,
									profile: "preserve",
								}
							: { action: "continue" };
					}
					const roster = await db
						.select({
							id: teamMembers.id,
							userId: teamMembers.userId,
							active: teamMembers.active,
						})
						.from(teamMembers)
						.where(ilike(teamMembers.email, email))
						.limit(2);
					if (roster.length !== 1) {
						return {
							action: "reject",
							code: "TEAM_ROSTER_MATCH_REQUIRED",
							message:
								"Contact an administrator to verify your team account email.",
						};
					}
					const member = roster[0];
					if (!member) {
						return {
							action: "reject",
							code: "TEAM_ROSTER_MATCH_REQUIRED",
							message:
								"Contact an administrator to verify your team account email.",
						};
					}
					if (!member.active) {
						return {
							action: "reject",
							code: "TEAM_MEMBER_INACTIVE",
							message: "This team account is inactive.",
						};
					}
					if (!member) {
						return {
							action: "reject",
							code: "TEAM_MEMBERSHIP_REQUIRED",
							message:
								"Your verified email is not on the application team roster.",
						};
					}
					if (member.userId) {
						return {
							action: "link",
							userId: member.userId,
							profile: "preserve",
						};
					}
					const existingUser = await database.findOne<{ id: string }>({
						model: "user",
						where: [{ field: "email", value: email, mode: "insensitive" }],
						select: ["id"],
					});
					return existingUser
						? { action: "link", userId: existingUser.id, profile: "preserve" }
						: { action: "continue" };
				} catch (error) {
					if (process.env.PLAYWRIGHT_TEST === "1") {
						console.error(
							"OIDC user resolution detail:",
							error instanceof Error
								? `${error.name}: ${error.message}\n${error.stack}`
								: error,
						);
					}
					throw error;
				}
			},
			provisionUserOnEveryLogin: true,
			async provisionUser({ user, userInfo, provider }) {
				if (
					provider.providerId !== providerId ||
					userInfo.emailVerified !== true ||
					typeof userInfo.email !== "string"
				)
					return;
				const email = userInfo.email.trim().toLowerCase();
				if (adminEmails.has(email)) return;
				const roster = await db
					.select({
						id: teamMembers.id,
						userId: teamMembers.userId,
						active: teamMembers.active,
					})
					.from(teamMembers)
					.where(ilike(teamMembers.email, email))
					.limit(2);
				if (roster.length !== 1 || !roster[0]?.active)
					throw new Error(
						"Verified email no longer resolves to one active team member.",
					);
				const member = roster[0];
				if (!member)
					throw new Error(
						"Verified email no longer resolves to one active team member.",
					);
				if (member.userId === user.id) return;
				if (member.userId)
					throw new Error("The team member is linked to a different account.");
				const [linked] = await db
					.update(teamMembers)
					.set({ userId: user.id })
					.where(and(eq(teamMembers.id, member.id), isNull(teamMembers.userId)))
					.returning({ userId: teamMembers.userId });
				if (linked?.userId !== user.id)
					throw new Error("Unable to safely link the verified account.");
			},
		}),
	],
});

export async function getAuthSession(headers: Headers) {
	return auth.api.getSession({ headers });
}

export function isAdministrator(email: string): boolean {
	return adminEmails.has(email.trim().toLowerCase());
}

export function isOidcConfigured(): boolean {
	return oidcConfigured;
}

export function getOidcDomain(): string | null {
	return oidcDomain ?? null;
}
