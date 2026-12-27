export type SupabaseEnvTarget = "configured" | "dev" | "custom" | "unconfigured";

export type SupabaseEnvAudit = {
  ok: boolean;
  target: SupabaseEnvTarget;
  projectRef: string | null;
  serverProjectRef: string | null;
  isExplicitDevWrapper: boolean;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
  errors: string[];
};

export function extractSupabaseProjectRef(
  supabaseUrl: string | undefined,
): string | null {
  const trimmed = (supabaseUrl ?? "").trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co(?:\/|$)/i);
  return match?.[1]?.toLowerCase() ?? null;
}

export function classifySupabaseProjectRef(
  projectRef: string | null,
  env: Record<string, string | undefined> = process.env,
): SupabaseEnvTarget {
  if (!projectRef) return "unconfigured";
  const expectedRef = (env.SUPABASE_EXPECTED_PROJECT_REF ?? "").trim().toLowerCase();
  const devRef = (env.SUPABASE_DEV_PROJECT_REF ?? "").trim().toLowerCase();
  if (expectedRef && projectRef === expectedRef) return "configured";
  if (devRef && projectRef === devRef) return "dev";
  return "custom";
}

export function inspectSupabaseEnvironment(
  env: Record<string, string | undefined> = process.env,
): SupabaseEnvAudit {
  const publicUrl = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const serverUrl = (env.SUPABASE_URL ?? "").trim();
  const publishableKey = (env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "").trim();
  const secretKey = (env.SUPABASE_SECRET_KEY ?? "").trim();
  const isExplicitDevWrapper = (env.NEXT_DEV_DIST_DIR ?? "").startsWith(".next-dev");
  const devRef = (env.SUPABASE_DEV_PROJECT_REF ?? "").trim().toLowerCase();

  const projectRef = extractSupabaseProjectRef(publicUrl);
  const serverProjectRef = extractSupabaseProjectRef(serverUrl);
  const target = classifySupabaseProjectRef(projectRef ?? serverProjectRef, env);
  const errors: string[] = [];

  if (!publicUrl || !projectRef) {
    errors.push(
      "NEXT_PUBLIC_SUPABASE_URL is missing or does not point to a valid Supabase project ref.",
    );
  }

  if (!serverUrl || !serverProjectRef) {
    errors.push(
      "SUPABASE_URL is missing or does not point to a valid Supabase project ref.",
    );
  }

  if (projectRef && serverProjectRef && projectRef !== serverProjectRef) {
    errors.push(
      `Supabase project mismatch: NEXT_PUBLIC_SUPABASE_URL points to ${projectRef}, while SUPABASE_URL points to ${serverProjectRef}.`,
    );
  }

  if (!publishableKey) {
    errors.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not configured.");
  }

  if (!secretKey) {
    errors.push("SUPABASE_SECRET_KEY is not configured.");
  } else if (
    (publishableKey && secretKey === publishableKey) ||
    secretKey.startsWith("sb_publishable_")
  ) {
    errors.push(
      "SUPABASE_SECRET_KEY appears to be a publishable key instead of a secret/service-role key.",
    );
  }

  if (
    !isExplicitDevWrapper &&
    devRef &&
    (projectRef === devRef || serverProjectRef === devRef)
  ) {
    errors.push(
      `Refusing silent DEV Supabase connection (${devRef}) outside explicit DEV mode.`,
    );
  }

  return {
    ok: errors.length === 0,
    target,
    projectRef,
    serverProjectRef,
    isExplicitDevWrapper,
    hasPublishableKey: Boolean(publishableKey),
    hasSecretKey: Boolean(secretKey),
    errors,
  };
}

let hasLoggedStartupEnv = false;

export function runStartupSupabaseEnvCheck(
  env: Record<string, string | undefined> = process.env,
): SupabaseEnvAudit {
  const audit = inspectSupabaseEnvironment(env);
  const devRef = (env.SUPABASE_DEV_PROJECT_REF ?? "").trim().toLowerCase();

  if (!hasLoggedStartupEnv) {
    hasLoggedStartupEnv = true;
    const refLabel = audit.projectRef ?? audit.serverProjectRef ?? "unknown";
    console.info(
      `[supabase-env] Active project ref: ${refLabel} (target=${audit.target}, publicKey=${audit.hasPublishableKey ? "set" : "missing"}, secretKey=${audit.hasSecretKey ? "set" : "missing"})`,
    );
  }

  if (!audit.ok) {
    for (const err of audit.errors) {
      console.error(`[supabase-env] ${err}`);
    }
    if (
      !audit.isExplicitDevWrapper &&
      devRef &&
      (audit.projectRef === devRef || audit.serverProjectRef === devRef)
    ) {
      throw new Error(audit.errors[audit.errors.length - 1]);
    }
  }

  return audit;
}

export function resetStartupSupabaseEnvLogForTests(): void {
  hasLoggedStartupEnv = false;
}
