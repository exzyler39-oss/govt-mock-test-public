# GOVT MOCK TEST

GOVT MOCK TEST is a web-based platform for competitive-exam preparation and mock-test practice built with Next.js, React, TypeScript, Tailwind CSS, and Supabase.

## Main capabilities

- Exam catalogue and exam-specific navigation.
- Timed mock tests, instructions, submissions, and detailed results.
- Topic-wise practice with difficulty filtering (`Easy`, `Medium`, `Hard`, `All Levels`) and chapter-wise previous-year question workflows.
- Custom paper creation (automatic and manual paper builder).
- Student profiles, exam preferences, notifications, and saved questions.
- Server-verified subscription checkout and Razorpay webhook integration.
- Referral coupons, wallet ledger, Play Together rooms, and RBAC-protected admin/support workflows.

## Technology

- Next.js 16 (App Router)
- React 19
- TypeScript
- Tailwind CSS 4
- Supabase (PostgreSQL, Auth, Realtime, and Storage)
- Razorpay server-side SDK (Test Mode compatible)

## Local development

Prerequisites:

- Node.js compatible with Next.js 16 (`24.x` / `20.x+`) and `npm`
- An isolated development Supabase project

1. Install dependencies:

```bash
npm ci
```

2. Copy `.env.example` to `.env.local` and configure credentials for your own development Supabase and Razorpay Test Mode instances:

```bash
cp .env.example .env.local
```

Never commit real `.env*` files, secret keys, or production credentials.

3. Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Available scripts:

- `npm run dev` — start the Next.js development server.
- `npm run dev:dev` — start the isolated development-environment wrapper using `.env.dev.local`.
- `npm run lint` — run ESLint.
- `npm run build` — build for production.

## Security and database safety

- Review `supabase/migrations/` carefully against your own development Supabase instance before applying schema migrations. Production-only hotfixes and internal operational SQL scripts are excluded from this repository.
- Privileged Supabase operations (`SUPABASE_SECRET_KEY`) and payment verification (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) execute strictly server-side.
- Report suspected security issues privately as described in [SECURITY.md](SECURITY.md).

## License

No open-source license has been selected or granted yet. Until the project owner chooses and adds a license, all rights remain reserved and this repository should not be treated as licensed for reuse, modification, or redistribution.

## Contributions

Contribution guidance is in [CONTRIBUTING.md](CONTRIBUTING.md). Security issues should be reported privately as described in [SECURITY.md](SECURITY.md). Audit notes for this snapshot are tracked in [docs/RELEASE_AUDIT.md](docs/RELEASE_AUDIT.md).

## Maintainer

Maintained by [@exzyler39-oss](https://github.com/exzyler39-oss).
