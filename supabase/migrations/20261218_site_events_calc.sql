-- 2026-12-18: "calc_cue" (click on the calculator cue near the top of a
-- write-up) and "calc_run" (an analysis started in the Case Value
-- Calculator), so calculator use can be measured week to week.
alter table public.site_events drop constraint if exists site_events_event_check;
alter table public.site_events add constraint site_events_event_check check (event in (
  'page_view', 'matter_page_view', 'panel_open', 'gate_shown', 'signin_open',
  'signup', 'signin', 'magic_link_sent', 'full_read', 'watchlist_cta',
  'share', 'source_click', 'search', 'permalink',
  'contact_submit', 'contact_email_click', 'docket_follow', 'read_end',
  'calc_cue', 'calc_run'
));
