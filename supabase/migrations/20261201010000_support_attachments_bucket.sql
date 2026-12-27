-- Phase 2D: Provision private storage bucket for support ticket attachments.
-- Do NOT execute automatically on production without explicit review/approval.
--
-- Storage RLS on storage.objects is enabled by default in Supabase (deny-by-default).
-- Zero anon/authenticated policies are granted for bucket_id = 'support-attachments':
-- all uploads and short-lived signed download URLs are mediated strictly by
-- authorized server endpoints via service_role after ticket permission checks.

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'support-attachments',
  'support-attachments',
  false,
  5242880,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'text/plain'
  ]::text[]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
