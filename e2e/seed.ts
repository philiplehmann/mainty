import { sql } from "bun";

await sql`INSERT INTO app_metadata (id, revision) VALUES (1, 0) ON CONFLICT (id) DO NOTHING`;
await sql`
	INSERT INTO team_members (id, name, email, active, sort_order)
	VALUES ('playwright-member', 'Playwright Member', 'member@example.com', true, 0),
		('cover-member', 'Cover Colleague', NULL, true, 1)
	ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
	active = true, sort_order = EXCLUDED.sort_order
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
	INSERT INTO task_groups (id, name, policy_mode, rotation_cycle, anchor_date)
	VALUES ('playwright-group', 'Availability checks', 'fixed', 'week', '2026-01-05')
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO task_group_members (group_id, member_id, position)
	VALUES ('playwright-group', 'playwright-member', 0), ('playwright-group', 'cover-member', 1)
	ON CONFLICT DO NOTHING
`;
await sql`
	INSERT INTO maintenance_tasks (id, title, description, group_id, weekdays, interval_weeks, start_date)
	VALUES ('daily-check', 'Daily availability check', '', 'playwright-group',
		ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[], 1, '2026-01-05')
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO maintenance_tasks (id, title, description, policy_mode,
		policy_rotation_cycle, policy_anchor_date, weekdays, interval_weeks, start_date, time_of_day)
	VALUES ('evening-check', 'Evening check', '', 'fixed', 'week', '2026-01-05',
		ARRAY[0]::smallint[], 1, '2026-01-05', '19:00')
	ON CONFLICT (id) DO NOTHING
`;
await sql`
	INSERT INTO task_policy_members (task_id, member_id, position)
	VALUES ('evening-check', 'playwright-member', 0), ('evening-check', 'cover-member', 1)
	ON CONFLICT DO NOTHING
`;
await sql.close();
