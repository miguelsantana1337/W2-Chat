process.env.NODE_ENV ??= "test";
process.env.LOG_LEVEL ??= "silent";
process.env.SUPABASE_URL ??= "https://fixture-project.supabase.co";
process.env.SUPABASE_ANON_KEY ??= "fixture-anon-key-at-least-twenty-characters";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "fixture-service-role-key-at-least-twenty-characters";
process.env.SETTINGS_ENCRYPTION_KEY ??= "a".repeat(64);
process.env.FEATURE_FLAGS_JSON ??= "{}";
