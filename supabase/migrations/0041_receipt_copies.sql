-- 0041 People copied (CC) on every receipt email
--
-- Edited under System settings > Receipts. Not public: only signed-in staff can read it.
-- Starts empty (nobody is copied). Safe to run more than once.
insert into public.system_settings (key, value, is_public) values ('receipt_cc', '""', false)
on conflict (key) do nothing;
