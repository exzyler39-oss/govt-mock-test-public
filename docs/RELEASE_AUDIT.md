# Public Release Audit

## Repository separation

- [x] Dedicated public destination created.
- [x] Destination starts with a clean Git history; no private source-repository commits were copied.
- [x] Public documentation (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`) and ignore rules (`.gitignore`) preserved.
- [x] Original private repository remains private and isolated.
- [x] Reviewed application source snapshot uploaded with placeholder `.env.example`.
- [x] Fresh-clone type checking, lint, unit tests, and production build verified.
- [ ] Open-source license selected and added by the project owner.

## Security audit actions completed

- Removed private Supabase production/development project identifiers from `lib/supabase/env-check.ts`, `lib/referrals/pricing.ts`, `scripts/with-dev-env.mjs`, migration comment headers, and automated tests (`tests/supabase-env-check.test.ts`, `tests/wallet-and-admin-referrals.test.ts`).
- Replaced personal/non-generic referral coupon strings in test fixtures (`tests/play-together.test.ts`, `tests/subscription-activation-and-referral-settlement.test.ts`).
- Excluded environment-specific operational SQL baselines and local staging verification scripts (`supabase/dev-*.sql`, `tests/local/*.sql`, `tests/sql/*.sql`).
- Excluded production-only hotfix migration `supabase/migrations/20261215140000_production_subscription_and_clawback_hotfix.sql` and internal checklist `docs/OPEN_SOURCE_RELEASE_CHECKLIST.md`.
- Verified server-side authorization guards across `app/api/admin/*`, `app/api/support-portal/*`, `app/api/subscription/*`, and HMAC signature verification in `app/api/webhooks/razorpay/route.ts`.
- Verified zero `.env*` secrets, zero private keys, zero user data dumps, and zero deployment configuration folders (`.vercel/`, `.next/`, `node_modules/`) exist in the public tree.

## Remaining owner actions

- Review and select an explicit open-source `LICENSE` file if permissive/copyleft distribution is desired.
- Keep `exzyler39-oss/govt-mock-test-public` unlinked from any Vercel production project or production Supabase secrets.
