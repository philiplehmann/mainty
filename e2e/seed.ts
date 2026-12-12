import { sql } from "bun";

// An owner must be linked to an account, so the administrator's user exists up
// front; verified SSO sign-in links the Keycloak identity to it by email.
await sql`
	INSERT INTO "user" (id, name, email, email_verified)
	VALUES ('seed-admin-user', 'Playwright Admin', 'admin@example.com', true),
		('seed-group-owner-user', 'Group Owner', 'groupowner@example.com', true)
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO organizations (id, name, slug) VALUES ('playwright-org', 'Playwright Org', 'playwright-org'),
		('other-org', 'Other Org', 'other-org')
	ON CONFLICT (id) DO NOTHING
`;
// Groups Org takes roles from Keycloak groups (see keycloak/maintenance-realm.json).
// The admin and member are seeded with the wrong roles: sign-in corrects them.
await sql`
	INSERT INTO organizations (id, name, slug, oidc_owner_group, oidc_admin_group)
	VALUES ('groups-org', 'Groups Org', 'groups-org', 'planner-owners', 'planner-admins')
	ON CONFLICT (id) DO UPDATE SET oidc_owner_group = EXCLUDED.oidc_owner_group,
	oidc_admin_group = EXCLUDED.oidc_admin_group
`;
await sql`
	INSERT INTO team_members (id, organization_id, name, email, role, active, sort_order, user_id)
	VALUES ('playwright-member', 'playwright-org', 'Playwright Member', 'member@example.com', 'member', true, 0, NULL),
		('cover-member', 'playwright-org', 'Cover Colleague', NULL, 'member', true, 1, NULL),
		('playwright-admin', 'playwright-org', 'Playwright Admin', 'admin@example.com', 'owner', true, 2, 'seed-admin-user'),
		('playwright-manager', 'playwright-org', 'Playwright Manager', 'manager@example.com', 'admin', true, 3, NULL),
		('playwright-colleague', 'playwright-org', 'Playwright Colleague', 'colleague@example.com', 'member', true, 4, NULL),
		('other-colleague', 'other-org', 'Other Colleague', NULL, 'member', true, 0, NULL),
		('group-owner', 'groups-org', 'Group Owner', 'groupowner@example.com', 'owner', true, 0, 'seed-group-owner-user'),
		('group-admin', 'groups-org', 'Group Admin', 'groupadmin@example.com', 'member', true, 1, NULL),
		('group-member', 'groups-org', 'Group Member', 'groupmember@example.com', 'admin', true, 2, NULL)
	ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
	role = EXCLUDED.role, active = true, sort_order = EXCLUDED.sort_order
`;
// A file in another organization, to check that it can't be reached from
// Playwright Org. Downloads are refused before storage is read, so no object
// is needed.
await sql`
	INSERT INTO files (id, organization_id, key, name, content_type, size, kind, member_id)
	VALUES ('other-org-receipt', 'other-org', 'other-org/files/other-org-receipt', 'secret.pdf',
		'application/pdf', 1, 'receipt', 'other-colleague')
	ON CONFLICT (id) DO NOTHING
`;
// Playwright Member works Mon–Fri; the colleague works every day so they can always cover.
await sql`
	INSERT INTO work_rules (member_id, id, sort_order, weekdays, interval_weeks, start_date)
	VALUES ('playwright-member', 'weekly', 0, ARRAY[0, 1, 2, 3, 4]::smallint[], 1, '2000-01-03'),
		('cover-member', 'weekly', 0, ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[], 1, '2000-01-03')
	ON CONFLICT (member_id, id) DO UPDATE SET weekdays = EXCLUDED.weekdays
`;
// Playwright Member owns every occurrence; Cover Colleague is the backup.
await sql`
	INSERT INTO task_groups (id, organization_id, name, policy_mode, rotation_cycle, anchor_date)
	VALUES ('playwright-group', 'playwright-org', 'Availability checks', 'fixed', 'week', '2026-01-05')
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO task_group_members (group_id, member_id, position)
	VALUES ('playwright-group', 'playwright-member', 0), ('playwright-group', 'cover-member', 1)
	ON CONFLICT DO NOTHING
`;
await sql`
	INSERT INTO maintenance_tasks (id, organization_id, title, description, group_id, weekdays, interval_weeks, start_date)
	VALUES ('daily-check', 'playwright-org', 'Daily availability check', '', 'playwright-group',
		ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[], 1, '2026-01-05')
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO maintenance_tasks (id, organization_id, title, description, policy_mode,
		policy_rotation_cycle, policy_anchor_date, weekdays, interval_weeks, start_date, time_of_day)
	VALUES ('evening-check', 'playwright-org', 'Evening check', '', 'fixed', 'week', '2026-01-05',
		ARRAY[0]::smallint[], 1, '2026-01-05', '19:00'),
		('other-secret-task', 'other-org', 'Other org secret task', '', 'fixed', 'week', '2026-01-05',
		ARRAY[0]::smallint[], 1, '2026-01-05', NULL)
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO task_policy_members (task_id, member_id, position)
	VALUES ('evening-check', 'playwright-member', 0), ('evening-check', 'cover-member', 1),
		('other-secret-task', 'other-colleague', 0)
	ON CONFLICT DO NOTHING
`;
await sql.close();
