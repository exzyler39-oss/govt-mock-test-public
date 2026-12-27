# Public Release Audit

## Repository separation

- [x] Dedicated public destination created.
- [x] Destination starts with a clean Git history; no source-repository commits were copied.
- [x] Initial public documentation and ignore rules added.
- [x] Original repository remains private.
- [ ] Reviewed application source snapshot uploaded.
- [ ] Fresh-clone build, lint, and tests verified.
- [ ] Open-source license selected and added by the project owner.

## Initial source inventory

The private preparation branch currently contains 470 tracked files. The inventory includes application routes, server-side authentication and payment code, admin/support functionality, Supabase migrations, environment-specific SQL scripts, tests, and development tooling.

The following items were identified during the initial targeted review and must not be copied as-is:

- lib/supabase/env-check.ts contains literal production and development Supabase project references. These need to be made configurable or removed from the public snapshot.
- supabase/migrations/20261215140000_production_subscription_and_clawback_hotfix.sql explicitly names a production Supabase project and is marked as a production hotfix. It is not suitable for a generic public migration set without a deliberate rewrite and review.
- supabase/dev-*.sql, tests/local/*.sql, and staging/verification SQL contain environment-specific operational logic and are excluded from the initial release candidate pending individual review.
- Admin, payment, authentication, support, and storage code needs a complete authorization and data-exposure review before publication.

## Required remaining checks

- Full current-file secret scan over the exact release candidate.
- Review Git history for previously committed credentials and decide whether any exposed credentials need rotation. The public destination intentionally does not inherit source history.
- Review all migrations for production identifiers, data, privileged grants, RLS behavior, and safe clean-install ordering.
- Review admin/payment/auth/support/storage routes and server-side boundaries.
- Add a placeholder-only .env.example based on verified required variables.
- Run install, lint, tests, and production build from a fresh clone with isolated development services.
- Confirm the public repository is not linked to the production Vercel project.
- Add a license only after the project owner confirms the chosen license.

## Current status

**This repository is a public release-preparation shell, not yet a complete open-source code release.** Do not describe the application source as published or the security audit as complete.
