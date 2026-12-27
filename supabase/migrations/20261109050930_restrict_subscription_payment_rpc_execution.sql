REVOKE ALL ON FUNCTION public.create_subscription_upgrade_purchase(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subscription_upgrade_purchase(uuid, uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_razorpay_subscription_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_razorpay_subscription_payment(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_subscription_upgrade(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_subscription_upgrade(uuid) TO service_role;
