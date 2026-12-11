begin;

create or replace function public.checkpoint_permissions()
returns jsonb language sql stable security definer set search_path='' as $$
  with access as (
    select max(booking_end) as booking_end, max(paper_end) as paper_end,
      (now() at time zone 'Asia/Bangkok')::date as today
    from student_care_private.student_access_dates()
  )
  select jsonb_build_object(
    'booking', coalesce(booking_end >= today, false),
    'papers', coalesce(paper_end >= today, false),
    'booking_end', booking_end,
    'website_end', paper_end,
    'pending_practice', case when booking_end >= today and paper_end >= today then (
      select count(*) from student_care_private.exam_practice_assignments
      where student_id = (select auth.uid()) and submitted_at is null
    ) else 0 end
  ) from access;
$$;

create or replace function public.my_exam_practice()
returns table(slot_id uuid, practice_title text, source_numbers integer[], assigned_at timestamptz,
  submitted_at timestamptz, score integer, questions jsonb)
language sql stable security definer set search_path = '' as $$
  select a.slot_id,a.practice_title,a.source_numbers,a.assigned_at,a.submitted_at,a.score,
    case when a.submitted_at is null then (
      select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','kind',q->>'kind','choices',q->'choices') order by position)
      from jsonb_array_elements(a.questions) with ordinality as t(q,position)
    ) end
  from student_care_private.exam_practice_assignments a
  where a.student_id=(select auth.uid()) and (select public.student_has_access()) and (select student_care_private.has_student_access())
  order by a.assigned_at desc;
$$;

create or replace function public.submit_exam_practice(p_slot uuid, p_answers jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare task student_care_private.exam_practice_assignments%rowtype; points integer;
begin
  if not public.student_has_access() or not student_care_private.has_student_access() then return 'denied'; end if;
  select * into task from student_care_private.exam_practice_assignments
    where slot_id=p_slot and student_id=auth.uid() for update;
  if not found then return 'missing'; end if;
  if task.submitted_at is not null then return 'submitted'; end if;
  if jsonb_typeof(p_answers) is distinct from 'array' then return 'invalid'; end if;
  if jsonb_array_length(p_answers) <> jsonb_array_length(task.questions) then return 'invalid'; end if;
  if exists (
    select 1 from jsonb_array_elements(task.questions) with ordinality q(question,n)
    cross join lateral (select p_answers->(q.n::int-1) as answer) a
    where not coalesce(case when q.question->>'kind'='grid'
      then jsonb_typeof(a.answer)='string' and student_care_private.grid_entry_allowed(a.answer#>>'{}')
      else jsonb_typeof(a.answer)='number' and a.answer#>>'{}' ~ '^[0-3]$' end,false)
  ) then return 'invalid'; end if;
  select count(*) into points from jsonb_array_elements(task.questions) with ordinality q(question,n)
    where student_care_private.exam_answer_correct(q.question,p_answers->(q.n::int-1));
  update student_care_private.exam_practice_assignments
    set answers=p_answers, score=points, submitted_at=clock_timestamp()
    where slot_id=p_slot and student_id=auth.uid();
  return 'submitted';
end;
$$;

create or replace function student_care_private.can_download_exam_image(object_name text)
returns boolean language sql stable security definer set search_path=''
as $$
 select student_care_private.is_admin() or (
   public.student_has_access() and student_care_private.has_student_access() and exists (
     select 1 from student_care_private.exam_practice_assignments a
     cross join lateral jsonb_array_elements(a.questions) q
     where a.student_id=auth.uid() and a.submitted_at is null
       and (strpos(q->>'prompt','[[image:'||object_name||'|') > 0
         or exists (select 1 from jsonb_array_elements_text(
           case when jsonb_typeof(q->'choices')='array' then q->'choices' else '[]'::jsonb end) c
           where strpos(c,'[[image:'||object_name||'|') > 0))
   )
 ) or (
   student_care_private.has_student_access() and exists (
     select 1 from student_care_private.seat_bookings b
     join public.calendar_slots s on s.id=b.slot_id
     join student_care_private.slot_exams x on x.slot_id=s.id
     join student_care_private.exam_sets e on e.id=x.exam_id
     left join student_care_private.exam_attempt_windows w on w.slot_id=s.id and w.student_id=b.student_id
     where b.student_id=auth.uid() and e.archived_at is null
       and statement_timestamp() >= s.starts_at-interval '24 hours' and statement_timestamp() < s.starts_at
       and coalesce(w.deadline > statement_timestamp(),e.duration_minutes is null)
       and not exists (select 1 from student_care_private.exam_submissions t where t.slot_id=s.id and t.student_id=b.student_id)
       and exists (
         select 1 from jsonb_array_elements(e.questions) q
         where strpos(q->>'prompt','[[image:'||object_name||'|') > 0
           or exists (select 1 from jsonb_array_elements_text(coalesce(q->'choices','[]'::jsonb)) c
             where strpos(c,'[[image:'||object_name||'|') > 0)
       )
   )
 );
$$;

commit;

