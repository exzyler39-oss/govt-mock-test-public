create or replace function public.get_admin_paid_order_total()
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(amount), 0)::numeric
  from public.payment_orders
  where lower(status) = 'paid';
$$;

revoke all on function public.get_admin_paid_order_total() from public, anon, authenticated;
grant execute on function public.get_admin_paid_order_total() to service_role;
