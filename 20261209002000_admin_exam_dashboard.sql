begin;

create function public.admin_exam_report_rounds()
returns jsonb language sql stable security definer set search_path=''
as $$
 select case when student_care_private.is_admin() then (
   select coalesce(jsonb_agg(jsonb_build_object(
     'slot_id',s.id,'starts_at',s.starts_at,'lesson_title',s.lesson_title,
     'exam_id',e.id,'exam_title',e.title,'archived',e.archived_at is not null,
     'submission_count',(
       select count(*) from student_care_private.exam_submissions t where t.slot_id=s.id
     )
   ) order by s.starts_at desc,s.id),'[]'::jsonb)
   from student_care_private.slot_exams x
   join public.calendar_slots s on s.id=x.slot_id
   join student_care_private.exam_sets e on e.id=x.exam_id
 ) else '[]'::jsonb end;
$$;

revoke all on function public.admin_exam_report_rounds() from public,anon;
grant execute on function public.admin_exam_report_rounds() to authenticated;

commit;
