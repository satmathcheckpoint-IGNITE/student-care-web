begin;

create table student_care_private.exam_practice_assignments (
  slot_id uuid not null,
  student_id uuid not null,
  practice_title text not null,
  source_numbers integer[] not null,
  questions jsonb not null,
  assigned_at timestamptz not null default now(),
  submitted_at timestamptz,
  answers jsonb,
  score integer,
  primary key (slot_id, student_id),
  foreign key (slot_id, student_id) references student_care_private.exam_submissions on delete cascade
);
alter table student_care_private.exam_practice_assignments enable row level security;
revoke all on student_care_private.exam_practice_assignments from public, anon, authenticated;

create function public.admin_unlink_exam_practice(p_source uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not student_care_private.is_admin() then return false; end if;
  delete from student_care_private.exam_practice_links where source_id=p_source;
  return true;
end;
$$;

create function public.admin_acknowledge_and_assign_practice(p_slot uuid, p_student uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  submission jsonb;
  source_exam_id uuid;
  source_questions jsonb;
  wrong integer[];
  mapping integer[];
  practice_title text;
  practice_questions jsonb;
  selected_questions jsonb;
begin
  if not student_care_private.is_admin() then return 'denied'; end if;

  select t.answers, e.id, e.questions into submission, source_exam_id, source_questions
    from student_care_private.exam_submissions t
    join public.calendar_slots s on s.id=t.slot_id
    join student_care_private.slot_exams x on x.slot_id=t.slot_id
    join student_care_private.exam_sets e on e.id=x.exam_id
    where t.slot_id=p_slot and t.student_id=p_student
      and (s.starts_at at time zone 'Asia/Bangkok')::date=(now() at time zone 'Asia/Bangkok')::date
    for update of t;
  if not found then return 'missing'; end if;

  if exists (select 1 from student_care_private.exam_practice_assignments
    where slot_id=p_slot and student_id=p_student) then return 'already_assigned'; end if;

  select array_agg(q.n::int order by q.n) into wrong
    from jsonb_array_elements(source_questions) with ordinality q(question,n)
    where not coalesce(student_care_private.exam_answer_correct(q.question,submission->(q.n::int-1)),false);

  if wrong is not null then
    select l.question_map, e.title, e.questions into mapping, practice_title, practice_questions
      from student_care_private.exam_practice_links l
      join student_care_private.exam_sets e on e.id=l.practice_id and e.archived_at is null
      where l.source_id=source_exam_id
      for share of l,e;
    if not found then return 'unlinked'; end if;
    if exists (select 1 from unnest(wrong) n where mapping[n] is null
      or mapping[n] not between 1 and jsonb_array_length(practice_questions)) then return 'incomplete'; end if;
    select jsonb_agg(practice_questions->(mapping[n]-1) order by n) into selected_questions from unnest(wrong) n;
    insert into student_care_private.exam_practice_assignments
      (slot_id,student_id,practice_title,source_numbers,questions)
      values (p_slot,p_student,practice_title,wrong,selected_questions);
  end if;

  insert into student_care_private.exam_acknowledgments (slot_id,student_id,acknowledged_by)
    values (p_slot,p_student,auth.uid()) on conflict do nothing;
  return case when wrong is null then 'acknowledged' else 'assigned' end;
end;
$$;

create or replace function public.admin_acknowledge_exam(p_slot uuid, p_student uuid)
returns boolean language sql security definer set search_path = '' as $$
  select public.admin_acknowledge_and_assign_practice(p_slot,p_student) in ('acknowledged','assigned','already_assigned');
$$;

create function public.my_exam_practice()
returns table(slot_id uuid, practice_title text, source_numbers integer[], assigned_at timestamptz,
  submitted_at timestamptz, score integer, questions jsonb)
language sql stable security definer set search_path = '' as $$
  select a.slot_id,a.practice_title,a.source_numbers,a.assigned_at,a.submitted_at,a.score,
    case when a.submitted_at is null then (
      select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','kind',q->>'kind','choices',q->'choices') order by position)
      from jsonb_array_elements(a.questions) with ordinality as t(q,position)
    ) end
  from student_care_private.exam_practice_assignments a
  where a.student_id=(select auth.uid()) and (select public.student_has_access())
  order by a.assigned_at desc;
$$;

create function public.submit_exam_practice(p_slot uuid, p_answers jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare task student_care_private.exam_practice_assignments%rowtype; points integer;
begin
  if not public.student_has_access() then return 'denied'; end if;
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

revoke all on function public.admin_unlink_exam_practice(uuid),
  public.admin_acknowledge_and_assign_practice(uuid,uuid), public.my_exam_practice(),
  public.submit_exam_practice(uuid,jsonb) from public, anon;
grant execute on function public.admin_unlink_exam_practice(uuid),
  public.admin_acknowledge_and_assign_practice(uuid,uuid), public.my_exam_practice(),
  public.submit_exam_practice(uuid,jsonb) to authenticated;
create or replace function public.admin_operations_today()
returns jsonb language sql stable security definer set search_path = '' as $$
  with today as (select (now() at time zone 'Asia/Bangkok')::date as day)
  select jsonb_build_object('day', d.day, 'rounds', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'title', s.lesson_title, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'owners', coalesce(to_jsonb(o.names), '[]'::jsonb), 'exam_title', e.title,
      'questions', coalesce(jsonb_array_length(e.questions),0),
      'practice_title', practice.title,
      'students', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.display_name, 'mode', b.attendance_mode,
          'submitted_at', sub.submitted_at, 'acknowledged_at', a.acknowledged_at,
          'practice_numbers', pa.source_numbers, 'practice_submitted_at', pa.submitted_at,
          'before_cutoff', sub.submitted_at < ((d.day + time '16:30') at time zone 'Asia/Bangkok'),
          'correct', case when sub.submitted_at is not null then (
            select jsonb_agg(coalesce(student_care_private.exam_answer_correct(q.question,sub.answers->(q.ord::int-1)),false) order by q.ord)
            from jsonb_array_elements(e.questions) with ordinality q(question,ord)
          ) end
        ) order by p.display_name, p.id)
        from student_care_private.seat_bookings b join public.profiles p on p.id = b.student_id
        left join student_care_private.exam_submissions sub on sub.slot_id = b.slot_id and sub.student_id = b.student_id
        left join student_care_private.exam_acknowledgments a on a.slot_id = b.slot_id and a.student_id = b.student_id
        left join student_care_private.exam_practice_assignments pa on pa.slot_id=b.slot_id and pa.student_id=b.student_id
        where b.slot_id = s.id
      ), '[]'::jsonb)
    ) order by s.starts_at)
    from public.calendar_slots s
    left join student_care_private.slot_owners o on o.slot_id = s.id
    left join student_care_private.slot_exams x on x.slot_id = s.id
    left join student_care_private.exam_sets e on e.id = x.exam_id
    left join student_care_private.exam_practice_links link on link.source_id=e.id
    left join student_care_private.exam_sets practice on practice.id=link.practice_id and practice.archived_at is null
    where s.starts_at >= (d.day::timestamp at time zone 'Asia/Bangkok')
      and s.starts_at < ((d.day+1)::timestamp at time zone 'Asia/Bangkok')
  ), '[]'::jsonb))
  from today d where student_care_private.is_admin();
$$;


create or replace function student_care_private.can_download_exam_image(object_name text)
returns boolean language sql stable security definer set search_path=''
as $$
 select student_care_private.is_admin() or (
   public.student_has_access() and exists (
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
