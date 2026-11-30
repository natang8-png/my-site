-- v16 (2026-11-30, Natan): צור קשר in the admin page gets 3 tabs: חדשות / ממתינים לפתיחה / טופלו.
-- waiting_at = the admin moved the message to "ממתינים לפתיחה" (he will open part of the site to the sender).
-- Safe to run more than once.
alter table public.contact_messages add column if not exists waiting_at timestamptz;
