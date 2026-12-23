-- Locking a project (workspace.ziroeda.com, 2026-12-23), as EasyEDA's workspace has it: "The
-- project cannot be edited after locking", and while it is locked every change is answered
-- "Project locked. Please unlock before operation". Its owner locks and unlocks it.
--
-- `locked_at` says when; null is unlocked. Enforced here and not only in the Workspace, because
-- the designer writes the row directly (commit_project), and an editor holds UPDATE on it
-- (projects_update_editor) - so a policy cannot say "owner only", and only this trigger sees
-- every write.
--
-- What a lock fixes is the project and its standing: its files, its name, its encrypted name and
-- manifest, whether it is in the Recycle Bin, and how it is shared. A write that changes none of
-- them (commit_project re-sending identical content stamps only updated_at) is let through, so a
-- device that had nothing to push is not told it failed.

alter table public.projects add column if not exists locked_at timestamptz;

-- The function as 20261222233000_recycle_bin.sql left it, with two more checks.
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

  -- Locking and unlocking are the owner's. Nullable again: unlocking is the change to null.
  if new.locked_at is distinct from old.locked_at and old.user_id <> auth.uid() then
    raise exception 'only the owner of a project can lock or unlock it';
  end if;

  -- Locked before this write and still locked after it: nothing about the project may change.
  -- Unlocking (to null) passes, and so does locking (old is null), with whatever else the same
  -- write carries.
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
