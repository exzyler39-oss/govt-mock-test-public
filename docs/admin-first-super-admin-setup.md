# First Super Admin setup

The admin role system is intentionally not self-bootstrapping. No public signup flow, browser request, or ordinary authenticated user can grant themselves admin access.

The database migration creates a one-time function:

`public.bootstrap_first_super_admin(user_id)`

It is executable by the database service role and database owner only, and it refuses to run after the first admin role exists.

## One-time setup

1. Open the Supabase project dashboard for the production project.
2. Go to **Authentication → Users** and locate the account that should own the platform.
3. Copy that account's **User UID**. Do not use an email address or profile row ID.
4. Open **SQL Editor** and run the following, replacing the placeholder with that exact User UID:

```sql
select public.bootstrap_first_super_admin('PASTE-CHOSEN-AUTH-USER-UUID-HERE');
```

5. Confirm the result is `true`.
6. Sign in to the website using that same account and open `/admin`.

The function inserts a `super_admin` role and an initial audit event. It cannot be used again after the first successful bootstrap.

## Role boundaries

- **Super Admin:** all admin modules, role administration, settings and audit history.
- **Admin:** operational management for students, exams, tests, questions, results, payments, verification and support. Cannot manage admin accounts.
- **Moderator:** support tickets, answer review, and limited read-only dashboard/student/results views.

All protected APIs must enforce permissions on the server. Hiding a menu item in the UI is not an authorization control.

## Important

Never share the service-role key or put it in a `NEXT_PUBLIC_*` variable. The bootstrap function must remain unavailable to `anon` and `authenticated` roles.
