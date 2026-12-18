-- 2026-12-17: "read_end" (reader reached the end of a page's main content),
-- for telling readers who finished a write-up from ones who left at once.
alter table public.site_events drop constraint if exists site_events_event_check;
alter table public.site_events add constraint site_events_event_check check (event in (
  'page_view', 'matter_page_view', 'panel_open', 'gate_shown', 'signin_open',
  'signup', 'signin', 'magic_link_sent', 'full_read', 'watchlist_cta',
  'share', 'source_click', 'search', 'permalink',
  'contact_submit', 'contact_email_click', 'docket_follow', 'read_end'
));
