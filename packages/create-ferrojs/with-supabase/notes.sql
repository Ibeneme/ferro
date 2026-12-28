-- Run this in Supabase under SQL Editor.
create table notes (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(text) between 1 and 200),
  created_at timestamptz not null default now()
);

-- Without these rules anyone could change or delete everything.
alter table notes enable row level security;
create policy "anyone can read" on notes for select using (true);
-- For trying it out only: before going online, allow signed-in users instead ("to authenticated").
create policy "anyone can add" on notes for insert with check (true);
