-- Team libraries: the parts a team shares - its symbols, footprints, 3D models and design blocks.
--
-- EasyEDA's teams own components and modules (Libraries > Team Libraries, Modules > Teams
-- Modules, a team's Team Components and Team Modules). Ours are stored the way the account's own
-- library folders are: as a project whose files are the libraries, laid out as the account's
-- folders are (Symbols/, Footprints/, 3D Models/, Design Blocks/). One per team, owned by the
-- team's owner and in the team, so everyone on the team is a member of it with the role the team
-- gives them (20261223140000_teams.sql: editors write, viewers read), and its key reaches them
-- from the owner's device as any team project's does.
--
-- The owner owns it because a project goes with its owner: somebody leaving a team takes their
-- projects out of it (team_members_sync), and a team's owner cannot leave it, only delete it.
--
-- It is made as any project is - the sync's commit writes the row - and then becomes the team's
-- in one update that sets both `team_id` and `team_library`, so no commit has to know of it.

alter table public.projects
  add column if not exists team_library boolean not null default false;

-- One per team.
create unique index if not exists projects_one_library_per_team
  on public.projects (team_id) where team_library;

create or replace function public.projects_team_library_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A team deleted sets its projects' team to null (the key's `on delete set null`): the library
  -- is then an ordinary project of the owner's, parts and all, which they can open or delete.
  if pg_trigger_depth() > 1 then
    if tg_op = 'UPDATE' and old.team_library and new.team_id is null then
      new.team_library := false;
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- An upsert's INSERT half carries the column's default, never true: a library is only made
    -- by the update below, which is where it is checked.
    if new.team_library then
      raise exception 'A team library is made from a project of the team owner''s.';
    end if;
    return new;
  end if;
  if new.team_library is distinct from old.team_library then
    if not new.team_library then
      raise exception 'A team library stays its team''s.';
    end if;
    -- The team owner's own project, in that team by the same update or before it.
    if auth.uid() is not null
       and (old.user_id <> auth.uid() or new.team_id is null
            or coalesce(public.team_role_of(new.team_id) = 'owner', false) is false) then
      raise exception 'Only the team''s owner can set up its library.';
    end if;
    return new;
  end if;
  if old.team_library and new.team_id is distinct from old.team_id then
    raise exception 'A team library stays its team''s.';
  end if;
  return new;
end;
$$;

drop trigger if exists projects_team_library_guard on public.projects;
create trigger projects_team_library_guard
  before insert or update of team_library, team_id on public.projects
  for each row execute function public.projects_team_library_guard();
