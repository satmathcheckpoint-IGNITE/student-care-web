begin;
alter table student_care_private.exam_submissions add column elapsed_ms jsonb;
create function student_care_private.save_exam_attempt(p_slot_id uuid,p_answers jsonb,p_elapsed_ms jsonb)
returns text language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; expected integer; learner uuid := auth.uid();
begin
 if not student_care_private.has_student_access() then return 'denied'; end if;
 select s.starts_at,jsonb_array_length(e.questions) into starts,expected
 from public.calendar_slots s join student_care_private.slot_exams x on x.slot_id=s.id
 join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id for share of s;
 if not found then return 'denied'; end if;
 perform 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=learner for share;
 if not found then return 'denied'; end if;
 if exists(select 1 from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=learner)
   then return 'submitted'; end if;
 if clock_timestamp()<starts-interval '24 hours' or clock_timestamp()>=starts then return 'closed'; end if;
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
revoke all on function student_care_private.save_exam_attempt(uuid,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.submit_slot_exam(p_slot_id uuid,p_answers jsonb)
returns text language sql security definer set search_path=''
as $$ select student_care_private.save_exam_attempt(p_slot_id,p_answers,null); $$;

create function public.submit_timed_slot_exam(p_slot_id uuid,p_answers jsonb,p_elapsed_ms jsonb)
returns text language sql security definer set search_path=''
as $$ select student_care_private.save_exam_attempt(p_slot_id,p_answers,p_elapsed_ms); $$;

create function public.slot_exam_timing(p_slot_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare is_admin boolean := student_care_private.is_admin();
        exam record;
        own_times jsonb;
        averages jsonb;
begin
 if not is_admin and (not student_care_private.has_student_access() or not exists (
   select 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid()
 )) then return null; end if;
 select s.starts_at, e.questions into exam from public.calendar_slots s
 join student_care_private.slot_exams x on x.slot_id=s.id
 join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id;
 if not found then return null; end if;
 if not is_admin then
   select elapsed_ms into own_times from student_care_private.exam_submissions
   where slot_id=p_slot_id and student_id=auth.uid();
   if not found then return null; end if;
 end if;
 if is_admin or now() >= exam.starts_at then
   select jsonb_agg(a.average_ms order by q.ordinality) into averages
   from jsonb_array_elements(exam.questions) with ordinality q(question,ordinality)
   cross join lateral (
     select round(avg((t.elapsed_ms->>(q.ordinality::int-1))::bigint)) as average_ms
     from student_care_private.exam_submissions t
     where t.slot_id=p_slot_id and t.elapsed_ms is not null
       and t.answers->>(q.ordinality::int-1) = q.question->>'correct'
   ) a;
 end if;
 return jsonb_build_object('own_ms',own_times,'average_ms',averages,'count',jsonb_array_length(exam.questions));
end;
$$;
revoke all on function public.submit_timed_slot_exam(uuid,jsonb,jsonb), public.slot_exam_timing(uuid) from public,anon;
grant execute on function public.submit_timed_slot_exam(uuid,jsonb,jsonb), public.slot_exam_timing(uuid) to authenticated;
commit;
