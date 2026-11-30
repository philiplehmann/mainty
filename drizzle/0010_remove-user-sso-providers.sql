-- The app only uses the operator-configured SSO provider (from environment
-- variables, never stored here). Any rows in this table were registered by
-- signed-in users through the plugin's default /sso/register endpoint, which is
-- now disabled (providersLimit: 0). Sign-in and callback still honour stored
-- rows, so remove them.
DELETE FROM "sso_provider";
