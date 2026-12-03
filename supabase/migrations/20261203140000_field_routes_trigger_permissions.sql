-- =====================================================================
-- OMSUN Platform — field routes: keep trigger functions out of the API
-- 2026-12-03. Builds on 20261203120000_field_routes.sql.
-- The live project grants new functions to anon/authenticated by default,
-- so the Supabase security advisor listed these. Triggers fire regardless.
-- =====================================================================

revoke execute on function
  public.tg_field_route_check(),
  public.tg_route_stop_update(),
  public.tg_route_stop_after(),
  public.tg_lead_field_insert()
from public, anon, authenticated;
