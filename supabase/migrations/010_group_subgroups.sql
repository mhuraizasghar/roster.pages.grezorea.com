-- Add subgroup hierarchy (parent_id) and ensure description exists on public.groups
ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';

ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES public.groups(id) ON DELETE CASCADE;

-- Replace flat (teacher_id, name) uniqueness with parent-scoped uniqueness
-- so different parent groups can each have e.g. "Section A"
ALTER TABLE public.groups
  DROP CONSTRAINT IF EXISTS groups_teacher_id_name_key;

DROP INDEX IF EXISTS idx_groups_teacher_parent_name;
CREATE UNIQUE INDEX idx_groups_teacher_parent_name
  ON public.groups (teacher_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

CREATE INDEX IF NOT EXISTS idx_groups_parent_id
  ON public.groups (teacher_id, parent_id);
