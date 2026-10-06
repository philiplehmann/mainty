import { sql } from "bun";

await sql`INSERT INTO app_metadata (id, revision) VALUES (1, 0) ON CONFLICT (id) DO NOTHING`;
await sql`
	INSERT INTO team_members (id, name, email, active, working_days, sort_order)
	VALUES ('playwright-member', 'Playwright Member', 'member@example.com', true, ARRAY[0, 1, 2, 3, 4]::smallint[], 0)
	ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
	active = true, working_days = EXCLUDED.working_days, sort_order = EXCLUDED.sort_order
`;
await sql.close();
