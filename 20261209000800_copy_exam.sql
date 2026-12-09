begin;
create function public.admin_exam_copy_source(p_exam_id uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
  select questions from student_care_private.exam_sets
  where id = p_exam_id and student_care_private.is_admin();
$$;
revoke all on function public.admin_exam_copy_source(uuid) from public, anon;
grant execute on function public.admin_exam_copy_source(uuid) to authenticated;
commit;
