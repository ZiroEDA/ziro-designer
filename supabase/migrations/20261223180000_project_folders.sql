-- Folders, EasyEDA's Personal Folders and Team Folders, and a team's picture.
--
-- A folder is its owner's (team_id null) or a team's, one level deep, and holds projects. A
-- project sits in at most one, and only in one of its own kind: a project in no team in a personal
-- folder of its owner, a project in a team in a folder of that team. Moving a project to another
-- team, or out of its team, takes it out of the old team's folder unless the same change names a
-- folder of the new one. Deleting a folder puts its projects back at the top of their list.
--
-- Folder names are stored as typed, as team names are: a folder is a label the lists show, not a
-- file, and a team's has to be readable by everyone on it without a key they would share.

-- ---------------------------------------------------------------------------
-- Folders

create table if not exists public.project_folders (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  team_id     uuid references public.teams (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 64),
  description text not null default '' check (char_length(description) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists project_folders_owner_idx on public.project_folders (owner_id) where team_id is null;
create index if not exists project_folders_team_idx on public.project_folders (team_id) where team_id is not null;

alter table public.projects
  add column if not exists folder_id uuid references public.project_folders (id) on delete set null;
create index if not exists projects_folder_idx on public.projects (folder_id) where folder_id is not null;

alter table public.project_folders enable row level security;

drop policy if exists "project_folders_select" on public.project_folders;
drop policy if exists "project_folders_insert" on public.project_folders;
drop policy if exists "project_folders_update" on public.project_folders;
drop policy if exists "project_folders_delete" on public.project_folders;
-- A personal folder is its owner's alone; a team's, everyone on the team sees.
create policy "project_folders_select" on public.project_folders for select
  using (case when team_id is null then owner_id = auth.uid()
              else public.team_role_of(team_id) is not null end);
-- Anyone who may put a project in the team may make it a folder.
create policy "project_folders_insert" on public.project_folders for insert
  with check (owner_id = auth.uid()
              and (team_id is null or public.team_role_of(team_id) in ('owner', 'editor')));
-- Its maker changes or deletes it; a team's owner, any of the team's.
create policy "project_folders_update" on public.project_folders for update
  using (owner_id = auth.uid() or (team_id is not null and public.team_role_of(team_id) = 'owner'));
create policy "project_folders_delete" on public.project_folders for delete
  using (owner_id = auth.uid() or (team_id is not null and public.team_role_of(team_id) = 'owner'));

-- Whose a folder is never changes: a renamed folder is the same folder, a moved one would not be.
create or replace function public.project_folders_freeze()
returns trigger
language plpgsql
as $$
begin
  if new.owner_id <> old.owner_id or new.team_id is distinct from old.team_id then
    raise exception 'A folder stays where it was made.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists project_folders_freeze on public.project_folders;
create trigger project_folders_freeze
  before update on public.project_folders
  for each row execute function public.project_folders_freeze();

-- ---------------------------------------------------------------------------
-- A project's folder

create or replace function public.projects_folder_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.project_folders%rowtype;
begin
  -- Into another team, or out of one: out of the old team's folder too, unless this same change
  -- names a folder to go in.
  if tg_op = 'UPDATE' and new.team_id is distinct from old.team_id
     and new.folder_id is not distinct from old.folder_id then
    new.folder_id := null;
  end if;
  if new.folder_id is null
     or (tg_op = 'UPDATE' and new.folder_id is not distinct from old.folder_id) then
    return new;
  end if;
  select * into f from public.project_folders where id = new.folder_id;
  if not found then
    raise exception 'That folder is not there any more.';
  end if;
  if f.team_id is distinct from new.team_id or (f.team_id is null and f.owner_id <> new.user_id) then
    raise exception 'A project goes in a personal folder of its owner, or in a folder of the team it is in.';
  end if;
  -- The moves the server makes itself (a team deleted, say) are nobody's to refuse.
  if auth.uid() is not null and pg_trigger_depth() <= 1 and new.user_id <> auth.uid()
     and not (f.team_id is not null and public.team_role_of(f.team_id) = 'owner') then
    raise exception 'Only the owner of a project, or of its team, can move it into a folder.';
  end if;
  return new;
end;
$$;

drop trigger if exists projects_folder_guard on public.projects;
create trigger projects_folder_guard
  before insert or update on public.projects
  for each row execute function public.projects_folder_guard();

-- ---------------------------------------------------------------------------
-- A team's picture: EasyEDA's Team Avatar. A small image the page made itself (it scales what was
-- picked down to 128 px), held as a data address so it needs no storage of its own; png, jpeg or
-- webp only, so nothing in it can run.

alter table public.teams
  add column if not exists avatar text
  check (avatar is null or (char_length(avatar) <= 60000
                            and avatar ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$'));
