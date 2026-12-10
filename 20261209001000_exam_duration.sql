begin;
alter table student_care_private.slot_exams add column duration_minutes integer
  check (duration_minutes between 1 and 1440);

create table student_care_private.exam_attempt_windows (
  slot_id uuid not null references student_care_private.slot_exams(slot_id),
  student_id uuid not null references public.profiles(id),
  deadline timestamptz not null,
  primary key (slot_id,student_id)
);
alter table student_care_private.exam_attempt_windows enable row level security;
revoke all on student_care_private.exam_attempt_windows from public,anon,authenticated;

create function public.admin_set_exam_duration(p_slot_id uuid,p_minutes integer)
returns text language plpgsql security definer set search_path=''
as $$
begin
 if not student_care_private.is_admin() then return 'denied'; end if;
 if p_minutes is not null and p_minutes not between 1 and 1440 then return 'invalid'; end if;
 perform 1 from public.calendar_slots where id=p_slot_id for update;
 if not found then return 'missing'; end if;
 update student_care_private.slot_exams set duration_minutes=p_minutes where slot_id=p_slot_id;
 if not found then return 'missing'; end if;
 return 'saved';
end;
$$;

create function public.start_slot_exam(p_slot_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; minutes integer; current_time_at timestamptz;
begin
 if not student_care_private.has_student_access() then return jsonb_build_object('status','denied'); end if;
 select s.starts_at,x.duration_minutes into starts,minutes from public.calendar_slots s
 join student_care_private.slot_exams x on x.slot_id=s.id where s.id=p_slot_id for update of s;
 if not found then return jsonb_build_object('status','none'); end if;
 perform 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid() for share;
 if not found then return jsonb_build_object('status','denied'); end if;
 current_time_at := clock_timestamp();
 if minutes is not null and current_time_at >= starts-interval '24 hours' and current_time_at < starts
   and not exists (select 1 from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=auth.uid()) then
   insert into student_care_private.exam_attempt_windows(slot_id,student_id,deadline)
   values (p_slot_id,auth.uid(),least(starts,current_time_at + make_interval(mins=>minutes)))
   on conflict (slot_id,student_id) do nothing;
 end if;
 return public.slot_exam(p_slot_id);
end;
$$;

create or replace function public.slot_exam(p_slot_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare row_data record; submitted timestamptz; deadline_at timestamptz; admin boolean := student_care_private.is_admin();
begin
 if not admin and not exists (
   select 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid()
 ) then return jsonb_build_object('status','denied'); end if;
 if not admin and not student_care_private.has_student_access() then return jsonb_build_object('status','denied'); end if;
 select s.starts_at,e.id,e.title,e.questions,x.duration_minutes into row_data
 from public.calendar_slots s left join student_care_private.slot_exams x on x.slot_id=s.id
 left join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id;
 if not found then return jsonb_build_object('status','denied'); end if;
 if admin then
   return jsonb_build_object('status','admin','duration_minutes',row_data.duration_minutes,'exam_id',row_data.id,'opens_at',row_data.starts_at-interval '24 hours',
     'submissions',(select coalesce(jsonb_agg(jsonb_build_object('name',p.display_name,'answers',t.answers,'submitted_at',t.submitted_at)
       order by t.submitted_at),'[]'::jsonb) from student_care_private.exam_submissions t
       join public.profiles p on p.id=t.student_id where t.slot_id=p_slot_id),
     'questions',row_data.questions);
 end if;
 if row_data.id is null then return jsonb_build_object('status','none'); end if;
 select submitted_at into submitted from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=auth.uid();

   select deadline into deadline_at from student_care_private.exam_attempt_windows
   where slot_id=p_slot_id and student_id=auth.uid();
 return jsonb_build_object('duration_minutes',row_data.duration_minutes,'deadline',deadline_at,'server_now',statement_timestamp(),'title',row_data.title,'opens_at',row_data.starts_at-interval '24 hours','closes_at',row_data.starts_at,
   'status',case when submitted is not null then 'submitted' when now()>=row_data.starts_at then 'closed'
     when now()<row_data.starts_at-interval '24 hours' then 'early' when row_data.duration_minutes is not null and deadline_at is null then 'ready' when deadline_at <= statement_timestamp() then 'expired' else 'open' end,
   'questions',case when submitted is null and now()>=row_data.starts_at-interval '24 hours' and now()<row_data.starts_at and (coalesce(deadline_at > statement_timestamp(), row_data.duration_minutes is null))
     then (select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','choices',q->'choices') order by ord)
       from jsonb_array_elements(row_data.questions) with ordinality as e(q,ord)) else null end);
end;
$$;
create or replace function student_care_private.save_exam_attempt(p_slot_id uuid,p_answers jsonb,p_elapsed_ms jsonb)
returns text language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; expected integer; minutes integer; attempt_deadline timestamptz; learner uuid := auth.uid();
begin
 if not student_care_private.has_student_access() then return 'denied'; end if;
 select s.starts_at,jsonb_array_length(e.questions)  ,x.duration_minutes into starts,expected,minutes
 from public.calendar_slots s join student_care_private.slot_exams x on x.slot_id=s.id
 join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id for share of s;
 if not found then return 'denied'; end if;
 perform 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=learner for share;
 if not found then return 'denied'; end if;
 if exists(select 1 from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=learner)
   then return 'submitted'; end if;
 if clock_timestamp()<starts-interval '24 hours' or clock_timestamp()>=starts then return 'closed'; end if;
 select deadline into attempt_deadline from student_care_private.exam_attempt_windows
   where slot_id=p_slot_id and student_id=learner;
 if minutes is not null and attempt_deadline is null then return 'not_started'; end if;
 if clock_timestamp() >= attempt_deadline then return 'closed'; end if;
 if jsonb_typeof(p_answers) is distinct from 'array' then return 'invalid'; end if;
 if jsonb_array_length(p_answers)<>expected or exists(
   select 1 from jsonb_array_elements(p_answers) a
   where jsonb_typeof(a)<>'number' or a::text !~ '^[0-3]$'
 ) then return 'invalid'; end if;
 if p_elapsed_ms is not null then
   if jsonb_typeof(p_elapsed_ms) <> 'array' then return 'invalid'; end if;
   if jsonb_array_length(p_elapsed_ms) <> expected or exists (
     select 1 from jsonb_array_elements(p_elapsed_ms) t
     where jsonb_typeof(t) <> 'number' or t::text !~ '^[0-9]{1,8}$'
   ) then return 'invalid'; end if;
   if (select sum(t::text::bigint) from jsonb_array_elements(p_elapsed_ms) t) > 86400000 then return 'invalid'; end if;
 end if;
 insert into student_care_private.exam_submissions(slot_id,student_id,answers,elapsed_ms)
 values(p_slot_id,learner,p_answers,p_elapsed_ms)
 on conflict(slot_id,student_id) do nothing;
 return 'submitted';
end;
$$;
revoke all on function public.start_slot_exam(uuid),public.admin_set_exam_duration(uuid,integer) from public,anon;
grant execute on function public.start_slot_exam(uuid),public.admin_set_exam_duration(uuid,integer) to authenticated;

update student_care_private.slot_exams x set duration_minutes=5
from public.calendar_slots s, student_care_private.exam_sets e
where s.id=x.slot_id and e.id=x.exam_id and e.title='Algebra1 (For 10 Dec)'
  and (s.starts_at at time zone 'Asia/Bangkok')::date=date '2026-12-10';
commit;
