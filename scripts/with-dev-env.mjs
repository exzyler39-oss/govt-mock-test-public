import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function parseEnvFile(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function validateDevEnvVars(envMap, options = {}) {
  const errors = [];
  const nextUrl = (envMap.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const serverUrl = (envMap.SUPABASE_URL || "").trim();
  const publishableKey = (envMap.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "").trim();
  const secretKey = (envMap.SUPABASE_SECRET_KEY || "").trim();
  const razorpayKeyId = (envMap.RAZORPAY_KEY_ID || "").trim();
  const expectedDevUrl = (
    options.expectedDevUrl ||
    envMap.EXPECTED_DEV_SUPABASE_URL ||
    ""
  ).trim();
  const forbiddenProdRef = (
    options.forbiddenProdRef ||
    envMap.SUPABASE_EXPECTED_PROJECT_REF ||
    ""
  ).trim();

  if (
    forbiddenProdRef &&
    (nextUrl.includes(forbiddenProdRef) || serverUrl.includes(forbiddenProdRef))
  ) {
    errors.push(
      `Refusing to start: Protected production project (${forbiddenProdRef}) detected in DEV configuration.`,
    );
  }

  if (!nextUrl.startsWith("https://") || !nextUrl.includes(".supabase.co")) {
    errors.push("NEXT_PUBLIC_SUPABASE_URL must be a valid Supabase HTTPS URL.");
  }

  if (!serverUrl.startsWith("https://") || !serverUrl.includes(".supabase.co")) {
    errors.push("SUPABASE_URL must be a valid Supabase HTTPS URL.");
  }

  if (expectedDevUrl && nextUrl !== expectedDevUrl) {
    errors.push(`NEXT_PUBLIC_SUPABASE_URL must equal ${expectedDevUrl}.`);
  }

  if (expectedDevUrl && serverUrl !== expectedDevUrl) {
    errors.push(`SUPABASE_URL must equal ${expectedDevUrl}.`);
  }

  if (nextUrl && serverUrl && nextUrl !== serverUrl) {
    errors.push("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_URL must point to the same project.");
  }

  if (!publishableKey) {
    errors.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required.");
  }

  if (!secretKey) {
    errors.push("SUPABASE_SECRET_KEY is not set in .env.dev.local.");
  } else if (
    secretKey === publishableKey ||
    secretKey.startsWith("sb_publishable_")
  ) {
    errors.push(
      "SUPABASE_SECRET_KEY cannot be a publishable/anon key; provide the DEV secret/service_role key.",
    );
  }

  if (razorpayKeyId && !razorpayKeyId.startsWith("rzp_test_")) {
    errors.push(
      "RAZORPAY_KEY_ID in DEV configuration must use Test Mode (rzp_test_).",
    );
  }

  return errors;
}

function main() {
  const rootDir = process.cwd();
  const devEnvPath = path.join(rootDir, ".env.dev.local");
  if (!fs.existsSync(devEnvPath)) {
    console.error(
      `Missing ${devEnvPath}. Create .env.dev.local targeting your isolated DEV Supabase project.`,
    );
    process.exit(1);
  }

  const parsed = parseEnvFile(fs.readFileSync(devEnvPath, "utf8"));
  const validationErrors = validateDevEnvVars(parsed, {
    forbiddenProdRef: process.env.SUPABASE_EXPECTED_PROJECT_REF,
    expectedDevUrl: process.env.EXPECTED_DEV_SUPABASE_URL,
  });
  if (validationErrors.length > 0) {
    console.error("[dev-env] DEV startup blocked:");
    for (const err of validationErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const childEnv = {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: parsed.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_URL: parsed.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: parsed.SUPABASE_SECRET_KEY,
    NEXT_DEV_DIST_DIR: process.env.NEXT_DEV_DIST_DIR || ".next-dev",
    ...(parsed.RAZORPAY_KEY_ID ? { RAZORPAY_KEY_ID: parsed.RAZORPAY_KEY_ID } : {}),
    ...(parsed.RAZORPAY_KEY_SECRET
      ? { RAZORPAY_KEY_SECRET: parsed.RAZORPAY_KEY_SECRET }
      : {}),
    ...(parsed.RAZORPAY_WEBHOOK_SECRET
      ? { RAZORPAY_WEBHOOK_SECRET: parsed.RAZORPAY_WEBHOOK_SECRET }
      : {}),
  };

  const args = process.argv.slice(2);
  const cmdArgs = args.length > 0 ? args : ["next", "dev", "-H", "127.0.0.1", "-p", "3002"];

  console.info(
    "[dev-env] Starting with isolated DEV Supabase environment (.env.dev.local).",
  );

  let command = process.execPath;
  let spawnArgs = cmdArgs;
  if (cmdArgs[0] === "next") {
    const nextBin = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
    if (fs.existsSync(nextBin)) {
      spawnArgs = [nextBin, ...cmdArgs.slice(1)];
    } else {
      command = process.platform === "win32" ? "npx.cmd" : "npx";
      spawnArgs = cmdArgs;
    }
  } else {
    command = process.platform === "win32" ? "npx.cmd" : "npx";
  }

  const child = spawn(command, spawnArgs, {
    stdio: "inherit",
    env: childEnv,
    shell: false,
  });

  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

if (
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.argv[1]?.endsWith("with-dev-env.mjs")
) {
  main();
}
