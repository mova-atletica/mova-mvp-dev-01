-- Courses (Labs): server-driven course steps + private media bucket.
-- Safe to re-run. Writes happen with the service role (content/scripts/publish_course.py);
-- clients only read, and only when signed in.

-- ---------------------------------------------------------------------------
-- courses
-- ---------------------------------------------------------------------------

create table if not exists public.courses (
  id text primary key,                       -- e.g. 'labs.how-to-use-mova'
  slug text not null unique,                 -- storage folder, e.g. 'how-to-use-mova'
  position integer not null default 0,
  active boolean not null default true,
  -- Optional localized copy ({"en": "...", "es": "...", "pt": "..."}). When null the
  -- app falls back to its bundled L10n keys.
  title_i18n jsonb,
  subtitle_i18n jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists courses_updated_at on public.courses;
create trigger courses_updated_at
  before update on public.courses
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- course_steps
-- ---------------------------------------------------------------------------

create table if not exists public.course_steps (
  id text primary key,                       -- e.g. 'labs.how-to-use-mova.a'
  course_id text not null references public.courses (id) on delete cascade,
  position integer not null,
  letter text not null,                      -- 'A', 'B', ...
  active boolean not null default true,

  -- Bundled L10n keys (existing steps). Used when the *_i18n columns are null.
  title_key text,
  body_key text,
  -- Server-side copy for new courses ({"en": "...", "es": "...", "pt": "..."}).
  title_i18n jsonb,
  body_i18n jsonb,

  -- Private bucket 'course-media'. Path includes the version so each publish is a new
  -- immutable object (cache-friendly): how-to-use-mova/a/loop-v2.mp4
  video_path text,
  poster_path text,
  version integer not null default 1 check (version >= 1),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint course_steps_has_text check (
    (title_key is not null or title_i18n is not null)
    and (body_key is not null or body_i18n is not null)
  )
);

create index if not exists course_steps_course_position_idx
  on public.course_steps (course_id, position);

drop trigger if exists course_steps_updated_at on public.course_steps;
create trigger course_steps_updated_at
  before update on public.course_steps
  for each row execute function public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: signed-in users read active rows. No client writes (service role bypasses RLS).
-- ---------------------------------------------------------------------------

alter table public.courses enable row level security;
alter table public.course_steps enable row level security;

drop policy if exists "courses_select_authenticated" on public.courses;
create policy "courses_select_authenticated"
  on public.courses for select
  to authenticated
  using (active);

drop policy if exists "course_steps_select_authenticated" on public.course_steps;
create policy "course_steps_select_authenticated"
  on public.course_steps for select
  to authenticated
  using (active);

-- ---------------------------------------------------------------------------
-- Storage: private bucket, signed-in users can read (createSignedURL needs select).
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'course-media',
  'course-media',
  false,
  52428800, -- 50 MB
  array['video/mp4', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "course_media_select_authenticated" on storage.objects;
create policy "course_media_select_authenticated"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'course-media');

-- ---------------------------------------------------------------------------
-- Seed: "How to use Mova" (steps A–G). Steps A–D get server videos once published
-- (video_path stays null until then). E–G keep the app's bundled videos for now.
-- ---------------------------------------------------------------------------

insert into public.courses (id, slug, position)
values ('labs.how-to-use-mova', 'how-to-use-mova', 0)
on conflict (id) do nothing;

insert into public.course_steps (id, course_id, position, letter, title_key, body_key)
values
  ('labs.how-to-use-mova.a', 'labs.how-to-use-mova', 0, 'A', 'labs.course.a.title', 'labs.course.a.body'),
  ('labs.how-to-use-mova.b', 'labs.how-to-use-mova', 1, 'B', 'labs.course.b.title', 'labs.course.b.body'),
  ('labs.how-to-use-mova.c', 'labs.how-to-use-mova', 2, 'C', 'labs.course.c.title', 'labs.course.c.body'),
  ('labs.how-to-use-mova.d', 'labs.how-to-use-mova', 3, 'D', 'labs.course.d.title', 'labs.course.d.body'),
  ('labs.how-to-use-mova.e', 'labs.how-to-use-mova', 4, 'E', 'labs.course.e.title', 'labs.course.e.body'),
  ('labs.how-to-use-mova.f', 'labs.how-to-use-mova', 5, 'F', 'labs.course.f.title', 'labs.course.f.body'),
  ('labs.how-to-use-mova.g', 'labs.how-to-use-mova', 6, 'G', 'labs.course.g.title', 'labs.course.g.body')
on conflict (id) do nothing;
