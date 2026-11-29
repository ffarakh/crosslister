-- Live listing management: a listing can be ended on eBay ('ended') and relisted later.

alter table public.platform_listings drop constraint if exists platform_listings_status_check;
alter table public.platform_listings add constraint platform_listings_status_check
  check (status in ('idle','submitting','published','failed','uncertain','blocked','ended'));

-- Same as 0001, plus: an 'ended' listing may be claimed again (relist).
create or replace function public.claim_platform_publish(p_listing uuid, p_platform text, p_hash text)
returns table (claimed boolean, status text, external_id text, external_url text, attempt int, submitted_at timestamptz)
language plpgsql security invoker set search_path = '' as $$
declare r public.platform_listings;
begin
  if not exists (select 1 from public.listings l where l.id = p_listing) then
    raise exception 'listing not found' using errcode = 'P0002';
  end if;

  insert into public.platform_listings (listing_id, platform)
  values (p_listing, p_platform)
  on conflict (listing_id, platform) do nothing;

  update public.platform_listings pl
     set status = 'submitting', content_hash = p_hash, attempt = pl.attempt + 1,
         submitted_at = now(), updated_at = now(), last_error = null
   where pl.listing_id = p_listing and pl.platform = p_platform
     and pl.status in ('idle','failed','blocked','ended')
  returning * into r;

  if found then
    return query select true, r.status, r.external_id, r.external_url, r.attempt, r.submitted_at;
  else
    return query select false, pl.status, pl.external_id, pl.external_url, pl.attempt, pl.submitted_at
      from public.platform_listings pl where pl.listing_id = p_listing and pl.platform = p_platform;
  end if;
end $$;

revoke execute on function public.claim_platform_publish(uuid, text, text) from public, anon;
grant execute on function public.claim_platform_publish(uuid, text, text) to authenticated;
