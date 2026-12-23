-- Texts for the new website design. The website has one fixed look; choosing a light or dark theme is a feature of the app,
-- so it is listed with the features of Acadamix. All features are now visible at once, so nobody has to "choose an area".
-- Applying it again changes nothing.

-- "image_dark" is the same screen in the dark theme. The website shows both next to each other.
update public.release_products set updated_at = now(), features = features || '[{"key": "theme", "title": "Light or dark, your choice", "status": "available", "description": "Every user picks the light or dark theme with one button at the top of the app.", "points": ["Works on every page of the app", "The app remembers the choice on that computer"], "image": "/screens/dashboard.webp", "image_dark": "/screens/dashboard-dark.webp"}]'::jsonb
 where slug = 'acadamix' and not features @> '[{"key": "theme"}]';

update public.website_pages set draft = jsonb_set(draft, '{explorer,body}', '"Everything it does is listed here. Anything not released yet is marked."')
 where draft #>> '{explorer,body}' = 'Choose an area to see what is in it. Anything not released yet is marked.';
with changed as (
 update public.website_pages set published = jsonb_set(published, '{explorer,body}', '"Everything it does is listed here. Anything not released yet is marked."'), revision = revision + 1, published_at = now()
  where published #>> '{explorer,body}' = 'Choose an area to see what is in it. Anything not released yet is marked.' returning key, revision, published_title, published_description, published)
insert into public.website_page_revisions(page_key, revision, title, description, content) select * from changed;

-- The same sentence for the page of a new product.
create or replace function private.website_product_page()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 insert into public.website_pages(key, sort_order, title, description, draft) values (new.slug, 100 + new.sort_order, left(new.name, 113)||' | RADX', left(new.summary, 320),
  jsonb_build_object('hero', jsonb_build_object('title', new.name, 'lead', new.summary),
   'overview', jsonb_build_object('title', '', 'body', ''), 'capabilities', '[]'::jsonb, 'benefits', '[]'::jsonb,
   'security', jsonb_build_object('title', '', 'body', '', 'points', '[]'::jsonb),
   'explorer', jsonb_build_object('title', 'What it does', 'body', 'Everything it does is listed here. Anything not released yet is marked.')))
 on conflict (key) do nothing;
 return new;
end; $$;
revoke all on function private.website_product_page() from public, anon, authenticated;
