-- The Recycle Bin (workspace.ziroeda.com, 2026-12-22).
--
-- Deleting a project from the Workspace bins it instead of dropping the row: `deleted_at` says
-- when, the project leaves every list and every device, and its owner can restore it or delete
-- it for good from the bin.
--
-- The row has to stay, and say so. A delete used to remove it outright, and a second device that
-- still held the project then pushed it back as a new one - to the sync, a row the cloud no
-- longer has is a project the cloud has never seen (sync.ts, the `!there` branch, base 0). A row
-- that says "deleted" is something the other devices can act on: they drop their copy.
--
-- Not hidden by row-level security, on purpose, for the same reason: a hidden row looks absent,
-- and absent is what makes another device push the project back. Clients read the column.

alter table public.projects add column if not exists deleted_at timestamptz;

-- Binning and restoring are the owner's, like switching sharing on: an editor holds UPDATE on
-- the row (projects_update_editor), so a policy cannot say it and this trigger has to. The
-- function as 20260904150000_link_access_owner_only.sql left it, with one more check.
create or replace function public.projects_freeze_identity()
returns trigger
language plpgsql
as $$
begin
  if new.uid <> old.uid or new.id <> old.id or new.user_id <> old.user_id then
    raise exception
      'a project''s identity is fixed; to re-own it, transfer it or copy it';
  end if;

  -- `is distinct from` rather than `<>`: link_access is nullable, and null is
  -- the value that matters most here -- switching sharing ON is exactly the
  -- change being guarded, and `null <> 'editor'` is null, which is not true,
  -- so `<>` would wave it straight through.
  if new.link_access is distinct from old.link_access and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can change how it is shared';
  end if;

  -- The same shape, and nullable for the same reason: restoring is the change to null.
  if new.deleted_at is distinct from old.deleted_at and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can delete or restore it';
  end if;

  return new;
end;
$$;
