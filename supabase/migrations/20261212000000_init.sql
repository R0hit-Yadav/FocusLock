-- FocusLock database schema for Supabase.
-- Applied by the Supabase GitHub integration, or run it once by hand: SQL Editor -> New query -> paste -> Run (safe to re-run).
-- Only the server (with the secret / service_role key) touches these tables. RLS is on with no
-- policies, so the public (anon / publishable) key that the browser uses for Realtime cannot read them.

create table if not exists users (
  srn         text primary key,
  name        text not null,
  stage       text not null,
  "group"     text,
  salt        text not null,
  hash        text not null,
  created_at  bigint not null
);

-- login sessions; only a SHA-256 of the cookie token is stored
create table if not exists auth_tokens (
  token_hash  text primary key,
  srn         text not null references users(srn) on delete cascade,
  created_at  bigint not null
);
create index if not exists auth_tokens_srn on auth_tokens(srn);

-- verified study seconds per user, day and subject
create table if not exists study_time (
  srn         text not null references users(srn) on delete cascade,
  day         date not null,
  subject_id  text not null,
  seconds     double precision not null default 0,
  primary key (srn, day, subject_id)
);
create index if not exists study_time_day on study_time(day);

-- session progress logs
create table if not exists logs (
  id            text primary key,
  srn           text not null references users(srn) on delete cascade,
  subject_id    text not null,
  room_id       text not null,
  start_ms      bigint not null,
  end_ms        bigint not null,
  verified_sec  integer not null default 0,
  duration_sec  integer not null default 0,
  chapter       text not null default '',
  progress      text not null default '',
  rating        smallint,
  focus         smallint,
  questions     integer not null default 0,
  completed     boolean not null default false,
  auto          boolean not null default false
);
create index if not exists logs_srn on logs(srn, start_ms desc);

-- shared PDFs (the files live in the "materials" storage bucket as <id>.pdf)
create table if not exists materials (
  id            text primary key,
  title         text not null,
  stage         text not null,
  subject_id    text not null,
  kind          text not null,
  attempt       text not null default '',
  size          integer not null,
  uploader      text not null,
  uploader_srn  text references users(srn) on delete set null,
  created_at    bigint not null,
  downloads     integer not null default 0
);

-- who is in a room right now (one row per open room tab, kept fresh by heartbeats)
create table if not exists live (
  id              text primary key,
  srn             text not null references users(srn) on delete cascade,
  name            text not null,
  room            text not null,
  subject_id      text not null,
  room_type       text not null,
  present         boolean not null default false,
  counting        boolean not null default false,
  last_beat       bigint not null,
  session_state   text,
  session_start   bigint,
  session_end     bigint,
  verified        double precision not null default 0
);
create index if not exists live_room on live(room);

-- room topic (the whiteboard is synced between the people in the room)
create table if not exists room_state (
  room        text primary key,
  topic       text not null default '',
  updated_at  bigint not null
);

alter table users       enable row level security;
alter table auth_tokens enable row level security;
alter table study_time  enable row level security;
alter table logs        enable row level security;
alter table materials   enable row level security;
alter table live        enable row level security;
alter table room_state  enable row level security;

-- atomic "add seconds" so overlapping heartbeats never lose time
create or replace function add_study_seconds(p_srn text, p_day date, p_subject text, p_secs double precision)
returns void language sql security definer set search_path = public as $$
  insert into study_time (srn, day, subject_id, seconds) values (p_srn, p_day, p_subject, p_secs)
  on conflict (srn, day, subject_id) do update set seconds = study_time.seconds + excluded.seconds;
$$;

-- total seconds per user since a day (null = all time)
create or replace function study_totals(p_from date)
returns table (srn text, seconds double precision) language sql stable security definer set search_path = public as $$
  select srn, sum(seconds) from study_time where p_from is null or day >= p_from group by srn;
$$;

create or replace function increment_downloads(p_id text)
returns void language sql security definer set search_path = public as $$
  update materials set downloads = downloads + 1 where id = p_id;
$$;

revoke execute on function add_study_seconds(text, date, text, double precision) from public, anon, authenticated;
revoke execute on function study_totals(date) from public, anon, authenticated;
revoke execute on function increment_downloads(text) from public, anon, authenticated;

-- private bucket for PDFs, 30 MB each
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('materials', 'materials', false, 31457280, array['application/pdf'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
