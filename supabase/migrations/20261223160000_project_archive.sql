-- Archiving a project (workspace.ziroeda.com, 2026-12-23), as EasyEDA's workspace has it: its
-- owner archives it ("The project cannot be edited after archiving"), it leaves the project lists
-- for the Archived one, and Unarchive brings it back.
--
-- `archived_at` says when; null is not archived. An archived project is a locked one: archiving
-- sets `locked_at` with it, and this trigger refuses a row that is archived and not locked. So
-- everything that already holds a locked project still - this trigger's own refusal, the
-- designer's "never push a locked project", the editor's strip - holds an archived one, and
-- Unarchive is the one way to unlock it.
--
-- The function as 20261223100000_project_lock.sql left it, with two more checks.

alter table public.projects add column if not exists archived_at timestamptz;

create or replace function public.projects_freeze_identity()
returns trigger
language plpgsql
as $$
begin
  if new.uid <> old.uid or new.id <> old.id or new.user_id <> old.user_id then
    raise exception
      'a project''s identity is fixed; to re-own it, transfer it or copy it';
  end if;
  if new.link_access is distinct from old.link_access and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can change how it is shared';
  end if;
  if new.deleted_at is distinct from old.deleted_at and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can delete or restore it';
  end if;
  -- Archive's own words first: archiving changes locked_at too.
  if new.archived_at is distinct from old.archived_at and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can archive or unarchive it';
  end if;
  if new.locked_at is distinct from old.locked_at and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can lock or unlock it';
  end if;
  -- Archived is locked: unlocking one that stays archived is refused, with EasyEDA's words.
  if new.archived_at is not null and new.locked_at is null then
    raise exception 'Project archived. Please unarchive before operation.';
  end if;
  if old.locked_at is not null and new.locked_at is not null and (
       new.files is distinct from old.files
    or new.name is distinct from old.name
    or new.enc_meta is distinct from old.enc_meta
    or new.deleted_at is distinct from old.deleted_at
    or new.link_access is distinct from old.link_access
  ) then
    raise exception 'Project locked. Please unlock before operation.';
  end if;
  return new;
end;
$$;
