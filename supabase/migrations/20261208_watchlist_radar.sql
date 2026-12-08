-- 2026-12-08: a watchlist can also say which record types and property types
-- it covers, so one alert profile drives both tracker matters and Distress
-- Radar records (Chapter 11, federal suits, foreclosure postings, CMBS, NYC).
-- Empty array = all. Used by js/alert-setup.js and send-morning-digest.
alter table public.watchlists add column if not exists kinds text[] not null default '{}';
alter table public.watchlists add column if not exists property_types text[] not null default '{}';
