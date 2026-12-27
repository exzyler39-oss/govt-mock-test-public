import assert from "node:assert/strict";
import test from "node:test";
import {
  extractSupabaseProjectRef,
  inspectSupabaseEnvironment,
  resetStartupSupabaseEnvLogForTests,
  runStartupSupabaseEnvCheck,
} from "../lib/supabase/env-check";

const DEMO_MAIN_REF = "demo-main-project-ref";
const DEMO_DEV_REF = "demo-dev-project-ref";

test("extractSupabaseProjectRef extracts lowercased project ref cleanly", () => {
  assert.equal(
    extractSupabaseProjectRef(`https://${DEMO_MAIN_REF}.supabase.co`),
    DEMO_MAIN_REF,
  );
  assert.equal(
    extractSupabaseProjectRef(`https://${DEMO_DEV_REF}.supabase.co/`),
    DEMO_DEV_REF,
  );
  assert.equal(extractSupabaseProjectRef(""), null);
});

test("inspectSupabaseEnvironment accepts matching configured Supabase env without leaking secrets", () => {
  const audit = inspectSupabaseEnvironment({
    SUPABASE_EXPECTED_PROJECT_REF: DEMO_MAIN_REF,
    NEXT_PUBLIC_SUPABASE_URL: `https://${DEMO_MAIN_REF}.supabase.co`,
    SUPABASE_URL: `https://${DEMO_MAIN_REF}.supabase.co`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dummy_public_value",
    SUPABASE_SECRET_KEY: "sb_secret_dummy_server_value",
  });

  assert.equal(audit.ok, true);
  assert.equal(audit.target, "configured");
  assert.equal(audit.projectRef, DEMO_MAIN_REF);
  assert.equal(audit.hasPublishableKey, true);
  assert.equal(audit.hasSecretKey, true);
  assert.deepEqual(audit.errors, []);
  const serialized = JSON.stringify(audit);
  assert.equal(serialized.includes("sb_secret_dummy_server_value"), false);
  assert.equal(serialized.includes("sb_publishable_dummy_public_value"), false);
});

test("runStartupSupabaseEnvCheck blocks configured DEV fallback when not in explicit DEV wrapper", () => {
  resetStartupSupabaseEnvLogForTests();
  assert.throws(
    () =>
      runStartupSupabaseEnvCheck({
        SUPABASE_DEV_PROJECT_REF: DEMO_DEV_REF,
        NEXT_PUBLIC_SUPABASE_URL: `https://${DEMO_DEV_REF}.supabase.co`,
        SUPABASE_URL: `https://${DEMO_DEV_REF}.supabase.co`,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dummy_public_value",
        SUPABASE_SECRET_KEY: "sb_secret_dummy_server_value",
      }),
    /Refusing silent DEV Supabase connection/,
  );
});

test("inspectSupabaseEnvironment detects URL project mismatch", () => {
  const audit = inspectSupabaseEnvironment({
    NEXT_PUBLIC_SUPABASE_URL: `https://${DEMO_MAIN_REF}.supabase.co`,
    SUPABASE_URL: `https://${DEMO_DEV_REF}.supabase.co`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dummy_public_value",
    SUPABASE_SECRET_KEY: "sb_secret_dummy_server_value",
  });

  assert.equal(audit.ok, false);
  assert.ok(audit.errors.some((err) => err.includes("Supabase project mismatch")));
});
