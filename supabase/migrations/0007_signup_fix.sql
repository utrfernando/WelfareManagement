-- Fix: the staff "Request access" form checks the username before the person has an account,
-- so the check must be callable by anonymous visitors. It only answers "is this username free?"
-- (the sign-up trigger still guarantees uniqueness on its own).
grant execute on function public.username_available(text) to anon;
