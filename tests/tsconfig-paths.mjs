import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "..");

function resolveLocalTarget(specifier) {
  const basePath = specifier.startsWith("@/")
    ? path.join(repoRoot, specifier.slice(2))
    : specifier;
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

const NEXT_SHIM_ALIASES = new Map([
  ["next/headers", path.join(repoRoot, "node_modules/next/headers.js")],
  ["next/navigation", path.join(repoRoot, "node_modules/next/navigation.js")],
  ["next/server", path.join(repoRoot, "node_modules/next/server.js")],
]);

const SERVER_ONLY_VIRTUAL_URL = "virtual:test-server-only";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        url: SERVER_ONLY_VIRTUAL_URL,
        shortCircuit: true,
      };
    }

    if (NEXT_SHIM_ALIASES.has(specifier)) {
      return {
        url: pathToFileURL(NEXT_SHIM_ALIASES.get(specifier)).href,
        shortCircuit: true,
      };
    }

    if (specifier.startsWith("@/")) {
      const target = resolveLocalTarget(specifier);
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://")
    ) {
      const parentDir = path.dirname(new URL(context.parentURL).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
      const target = resolveLocalTarget(path.resolve(parentDir, specifier));
      if (target) {
        return { url: target, shortCircuit: true };
      }
    }

    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === SERVER_ONLY_VIRTUAL_URL) {
      return {
        format: "module",
        source: "export {};",
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
