-- Teams: a group of people whose projects are shared with every one of them.
--
-- EasyEDA's teams own projects. Ours cannot: every project is encrypted to its owner's key, and
-- only a key holder can hand the key on. So a project stays its owner's, and putting it in a team
-- makes every team member a member of the project, with the role the team gives them. The server
-- does the membership at once; the key follows from the project owner's device, which seals it to
-- each new member (`my_team_key_work` says which), and rotates it after somebody leaves, so they
-- can open nothing written afterwards.
--
-- A membership that came from a team says so (`project_members.via_team`), and goes when its
-- reason goes: the person leaves the team, the project leaves the team, the team is deleted. A
-- membership given by hand stays whatever the team does.

-- ---------------------------------------------------------------------------
-- Tables

create table if not exists public.teams (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references auth.users (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 64),
  intro      text not null default '' check (char_length(intro) <= 200),
  created_at timestamptz not null default now()
);

-- The creator holds a row too, as 'owner': a team's roster is this table alone.
create table if not exists public.team_members (
  team_id   uuid not null references public.teams (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      public.project_role not null default 'editor',
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index if not exists team_members_user_idx on public.team_members (user_id);

-- An invitation by address. Seen by the invitee through `my_team_invites` when they sign in with
-- that address - no link, no token, and nobody learns whether an address has an account.
create table if not exists public.team_invites (
  team_id    uuid not null references public.teams (id) on delete cascade,
  email      text not null check (email = lower(btrim(email)) and position('@' in email) > 1),
  role       public.project_role not null default 'editor' check (role <> 'owner'),
  invited_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (team_id, email)
);

alter table public.projects
  add column if not exists team_id uuid references public.teams (id) on delete set null;
create index if not exists projects_team_idx on public.projects (team_id) where team_id is not null;

-- Deleting a team removes the memberships it gave, as the person leaving does.
alter table public.project_members
  add column if not exists via_team uuid references public.teams (id) on delete cascade;

-- A project whose key must change: somebody who held it is no longer on it. Written by the
-- triggers below, done and deleted by the owner's device - only it can make a new key.
create table if not exists public.project_key_rotations (
  project_uid  uuid primary key references public.projects (uid) on delete cascade,
  requested_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Who you are on a team

create or replace function public.team_role_of(p_team uuid)
returns public.project_role
language sql
stable
security definer
set search_path = public
as $$
  select m.role from public.team_members m where m.team_id = p_team and m.user_id = auth.uid();
$$;

-- The role a team member gets on the team's projects: the team's owner works on them as an editor.
create or replace function public.team_project_role(p_role public.project_role)
returns public.project_role
language sql
immutable
as $$
  select case when p_role = 'viewer' then 'viewer'::public.project_role
              else 'editor'::public.project_role end;
$$;

-- ---------------------------------------------------------------------------
-- Row security

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_invites enable row level security;
alter table public.project_key_rotations enable row level security;

drop policy if exists "teams_select_member" on public.teams;
drop policy if exists "teams_update_owner" on public.teams;
drop policy if exists "teams_delete_owner" on public.teams;
-- No insert policy: a team is made by `create_team`, with its owner's row, in one step.
create policy "teams_select_member" on public.teams for select
  using (public.team_role_of(id) is not null);
create policy "teams_update_owner" on public.teams for update
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "teams_delete_owner" on public.teams for delete
  using (owner_id = auth.uid());

drop policy if exists "team_members_select" on public.team_members;
drop policy if exists "team_members_update_owner" on public.team_members;
drop policy if exists "team_members_delete" on public.team_members;
-- No insert policy: people join by accepting (`accept_team_invite`), the owner by `create_team`.
create policy "team_members_select" on public.team_members for select
  using (public.team_role_of(team_id) is not null);
-- The owner sets the others' roles; nobody becomes or stops being the owner here.
create policy "team_members_update_owner" on public.team_members for update
  using (public.team_role_of(team_id) = 'owner' and role <> 'owner')
  with check (role <> 'owner');
-- The owner takes others off; anyone but the owner may leave. The owner deletes the team instead.
create policy "team_members_delete" on public.team_members for delete
  using (role <> 'owner' and (public.team_role_of(team_id) = 'owner' or user_id = auth.uid()));

drop policy if exists "team_invites_owner" on public.team_invites;
create policy "team_invites_owner" on public.team_invites for all
  using (public.team_role_of(team_id) = 'owner')
  with check (public.team_role_of(team_id) = 'owner' and invited_by = auth.uid());

drop policy if exists "project_key_rotations_owner" on public.project_key_rotations;
create policy "project_key_rotations_owner" on public.project_key_rotations for select
  using (exists (select 1 from public.projects p where p.uid = project_uid and p.user_id = auth.uid()));
drop policy if exists "project_key_rotations_done" on public.project_key_rotations;
create policy "project_key_rotations_done" on public.project_key_rotations for delete
  using (exists (select 1 from public.projects p where p.uid = project_uid and p.user_id = auth.uid()));

-- ---------------------------------------------------------------------------
-- Making a team, and joining one

create or replace function public.create_team(p_name text, p_intro text default '')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  t uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to create a team.';
  end if;
  insert into public.teams (owner_id, name, intro)
       values (auth.uid(), btrim(p_name), coalesce(p_intro, ''))
    returning id into t;
  insert into public.team_members (team_id, user_id, role) values (t, auth.uid(), 'owner');
  return t;
end;
$$;

-- The invitations addressed to the signed-in account's address.
create or replace function public.my_team_invites()
returns table (team_id uuid, team_name text, invited_by_email text, role public.project_role,
               created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select i.team_id, t.name, u.email::text, i.role, i.created_at
    from public.team_invites i
    join public.teams t on t.id = i.team_id
    left join auth.users u on u.id = i.invited_by
   where i.email = lower(coalesce(auth.jwt() ->> 'email', ''))
   order by i.created_at;
$$;

create or replace function public.accept_team_invite(p_team uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.project_role;
  me text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  delete from public.team_invites where team_id = p_team and email = me returning role into r;
  if r is null then
    raise exception 'This invitation is no longer open.';
  end if;
  insert into public.team_members (team_id, user_id, role)
       values (p_team, auth.uid(), r)
  on conflict (team_id, user_id) do nothing;
end;
$$;

create or replace function public.decline_team_invite(p_team uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.team_invites
   where team_id = p_team and email = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

-- A team's people with their addresses, for those on it.
create or replace function public.team_roster(p_team uuid)
returns table (user_id uuid, email text, role public.project_role, joined_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.team_role_of(p_team) is null then
    raise exception 'this team is not available';
  end if;
  return query
    select m.user_id, u.email::text, m.role, m.joined_at
      from public.team_members m
      join auth.users u on u.id = m.user_id
     where m.team_id = p_team
     order by (m.role = 'owner') desc, m.joined_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Keeping project memberships in step with teams

-- Somebody stops being on a project because of a team: their membership and their key go, and
-- the project's key is to change.
create or replace function public.team_drop_member(p_project uuid, p_user uuid, p_team uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.project_members
   where project_uid = p_project and user_id = p_user and via_team = p_team;
  if found then
    delete from public.project_keys where project_uid = p_project and user_id = p_user;
    insert into public.project_key_rotations (project_uid) values (p_project)
    on conflict (project_uid) do nothing;
  end if;
end;
$$;

-- Moving a project in or out of a team: its owner only, and only into a team they work on.
create or replace function public.projects_team_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.team_id is not distinct from old.team_id then
    return new;
  end if;
  if new.team_id is null and tg_op = 'INSERT' then
    return new;
  end if;
  -- An upsert's INSERT half fires this for a row that is already there: what decides is whether
  -- the team changes, and saving a project in a team leaves it where it was.
  if tg_op = 'INSERT' and exists (select 1 from public.projects p
                                   where p.uid = new.uid and p.team_id is not distinct from new.team_id) then
    return new;
  end if;
  -- The triggers below move projects too - out of a team somebody leaves, or one deleted - and
  -- those are not the caller's own moves.
  if pg_trigger_depth() > 1 then
    return new;
  end if;
  if auth.uid() is not null then
    if tg_op = 'UPDATE' and old.user_id <> auth.uid() then
      raise exception 'Only the owner of a project can move it to a team.';
    end if;
    if new.team_id is not null and coalesce(public.team_role_of(new.team_id) in ('owner', 'editor'), false) is false then
      raise exception 'You can only move a project into a team you work on.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.projects_team_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
begin
  if tg_op = 'UPDATE' and old.team_id is not null and old.team_id is distinct from new.team_id then
    for m in select pm.user_id from public.project_members pm
              where pm.project_uid = new.uid and pm.via_team = old.team_id loop
      perform public.team_drop_member(new.uid, m.user_id, old.team_id);
    end loop;
  end if;
  if new.team_id is not null and (tg_op = 'INSERT' or old.team_id is distinct from new.team_id) then
    insert into public.project_members (project_uid, user_id, role, invited_by, via_team)
    select new.uid, tm.user_id, public.team_project_role(tm.role), new.user_id, new.team_id
      from public.team_members tm
     where tm.team_id = new.team_id and tm.user_id <> new.user_id
    on conflict (project_uid, user_id) do nothing;
  end if;
  return null;
end;
$$;

create or replace function public.team_members_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
begin
  if tg_op = 'INSERT' then
    insert into public.project_members (project_uid, user_id, role, invited_by, via_team)
    select pr.uid, new.user_id, public.team_project_role(new.role), pr.user_id, new.team_id
      from public.projects pr
     where pr.team_id = new.team_id and pr.user_id <> new.user_id
    on conflict (project_uid, user_id) do nothing;
  elsif tg_op = 'UPDATE' then
    update public.project_members
       set role = public.team_project_role(new.role)
     where user_id = new.user_id and via_team = new.team_id;
  elsif tg_op = 'DELETE' then
    -- Whoever leaves takes their own projects out of the team: a project stays its owner's.
    update public.projects set team_id = null
     where team_id = old.team_id and user_id = old.user_id;
    for p in select pm.project_uid from public.project_members pm
              where pm.user_id = old.user_id and pm.via_team = old.team_id loop
      perform public.team_drop_member(p.project_uid, old.user_id, old.team_id);
    end loop;
  end if;
  return null;
end;
$$;

-- A team deleted takes its memberships with it (`via_team` cascades); the keys go the same way
-- as for somebody leaving, before the rows do.
create or replace function public.teams_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
begin
  for m in select pm.project_uid, pm.user_id from public.project_members pm
            where pm.via_team = old.id loop
    perform public.team_drop_member(m.project_uid, m.user_id, old.id);
  end loop;
  return old;
end;
$$;

drop trigger if exists projects_team_guard on public.projects;
create trigger projects_team_guard
  before insert or update of team_id on public.projects
  for each row execute function public.projects_team_guard();

drop trigger if exists projects_team_sync on public.projects;
create trigger projects_team_sync
  after insert or update of team_id on public.projects
  for each row execute function public.projects_team_sync();

drop trigger if exists team_members_sync on public.team_members;
create trigger team_members_sync
  after insert or update of role or delete on public.team_members
  for each row execute function public.team_members_sync();

drop trigger if exists teams_before_delete on public.teams;
create trigger teams_before_delete
  before delete on public.teams
  for each row execute function public.teams_before_delete();

-- ---------------------------------------------------------------------------
-- What the owner's device has to do: seal the key to team members who have none, and rotate
-- where somebody has gone.

create or replace function public.my_team_key_work()
returns table (project_uid uuid, rotate boolean, missing uuid[])
language sql
stable
security definer
set search_path = public
as $$
  select p.uid,
         exists (select 1 from public.project_key_rotations r where r.project_uid = p.uid),
         coalesce(array(
           select m.user_id from public.project_members m
            where m.project_uid = p.uid and m.via_team is not null
              and not exists (select 1 from public.project_keys k
                               where k.project_uid = p.uid and k.user_id = m.user_id)
         ), '{}')
    from public.projects p
   where p.user_id = auth.uid()
     and p.enc_meta is not null
     and (exists (select 1 from public.project_key_rotations r where r.project_uid = p.uid)
          or exists (select 1 from public.project_members m
                      where m.project_uid = p.uid and m.via_team is not null
                        and not exists (select 1 from public.project_keys k
                                         where k.project_uid = p.uid and k.user_id = m.user_id)));
$$;

-- ---------------------------------------------------------------------------
-- Grants

revoke all on function public.team_role_of(uuid) from public;
revoke all on function public.create_team(text, text) from public;
revoke all on function public.my_team_invites() from public;
revoke all on function public.accept_team_invite(uuid) from public;
revoke all on function public.decline_team_invite(uuid) from public;
revoke all on function public.team_roster(uuid) from public;
revoke all on function public.team_drop_member(uuid, uuid, uuid) from public;
revoke all on function public.my_team_key_work() from public;
grant execute on function public.team_role_of(uuid) to authenticated;
grant execute on function public.create_team(text, text) to authenticated;
grant execute on function public.my_team_invites() to authenticated;
grant execute on function public.accept_team_invite(uuid) to authenticated;
grant execute on function public.decline_team_invite(uuid) to authenticated;
grant execute on function public.team_roster(uuid) to authenticated;
grant execute on function public.my_team_key_work() to authenticated;

grant select, update, delete on public.teams to authenticated;
grant select, update, delete on public.team_members to authenticated;
grant select, insert, delete on public.team_invites to authenticated;
grant select, delete on public.project_key_rotations to authenticated;
