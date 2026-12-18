-- UFL Fantasy — 017: fix for 016. Supabase's API (pg-safeupdate) refuses a DELETE with no WHERE
-- clause, even inside a function, so Admin → "Set up notifications" failed with
-- "DELETE requires a WHERE clause". Same function, with an explicit WHERE.
-- Run AFTER 016. Safe to re-run. Same signature, so existing grants stay.

create or replace function public.admin_set_push_keys(p_public text, p_private_sha256 text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(p_public, '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p_private_sha256, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad key format.';
  end if;
  insert into push_config (id, public_key, private_key_sha256, updated_at) values (1, p_public, p_private_sha256, now())
  on conflict (id) do update set public_key = excluded.public_key, private_key_sha256 = excluded.private_key_sha256, updated_at = now();
  -- Old devices were subscribed with the old key.
  delete from push_subscriptions where id is not null;
end $$;
