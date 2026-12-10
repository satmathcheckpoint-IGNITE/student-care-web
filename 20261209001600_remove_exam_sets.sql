begin;

alter table student_care_private.exam_sets add column archived_at timestamptz;

create function public.admin_remove_exam_set(p_exam_id uuid)
returns text language plpgsql security definer set search_path=''
as $$
begin
 if not student_care_private.is_admin() then return 'denied'; end if;
 update student_care_private.exam_sets
 set archived_at=coalesce(archived_at,clock_timestamp())
 where id=p_exam_id;
 if not found then return 'missing'; end if;
 return 'removed';
end;
$$;

create function public.slot_exam_was_removed(p_slot_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$
 select exists (
   select 1 from student_care_private.seat_bookings b
   join student_care_private.slot_exams x on x.slot_id=b.slot_id
   join student_care_private.exam_sets e on e.id=x.exam_id
   where b.student_id=auth.uid() and b.slot_id=p_slot_id and e.archived_at is not null
 );
$$;

revoke all on function public.admin_remove_exam_set(uuid),public.slot_exam_was_removed(uuid) from public,anon;
grant execute on function public.admin_remove_exam_set(uuid),public.slot_exam_was_removed(uuid) to authenticated;
create or replace function public.admin_exam_sets_with_duration()
returns table(id uuid,title text,question_count integer,duration_minutes integer)
language sql stable security definer set search_path=''
as $$
 select e.id,e.title,jsonb_array_length(e.questions),e.duration_minutes
 from student_care_private.exam_sets e
 where student_care_private.is_admin() and e.archived_at is null order by e.created_at desc;
$$;
create or replace function public.admin_exam_sets()
returns table(id uuid,title text,question_count integer)
language sql stable security definer set search_path=''
as $$
 select e.id,e.title,jsonb_array_length(e.questions) from student_care_private.exam_sets e
 where student_care_private.is_admin() and e.archived_at is null order by e.created_at desc;
$$;
create or replace function public.admin_exam_copy_source(p_exam_id uuid)
returns jsonb language sql stable security definer set search_path=''
as $$
  select questions from student_care_private.exam_sets
  where id = p_exam_id and archived_at is null and student_care_private.is_admin();
$$;
create or replace function public.admin_set_exam_set_duration(p_exam_id uuid,p_minutes integer)
returns text language plpgsql security definer set search_path=''
as $$
begin
 if not student_care_private.is_admin() then return 'denied'; end if;
 if p_minutes is not null and p_minutes not between 1 and 1440 then return 'invalid'; end if;
 update student_care_private.exam_sets set duration_minutes=p_minutes where id=p_exam_id and archived_at is null;
 if not found then return 'missing'; end if;
 return 'saved';
end;
$$;
create or replace function public.admin_attach_exam(p_slot_id uuid,p_exam_id uuid)
returns text language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; previous uuid;
begin
 if not student_care_private.is_admin() then return 'denied'; end if;
 select starts_at into starts from public.calendar_slots where id=p_slot_id for update;
 if not found or starts <= clock_timestamp() then return 'closed'; end if;
 select exam_id into previous from student_care_private.slot_exams where slot_id=p_slot_id;
 if previous = p_exam_id then return 'saved'; end if;
 if previous is not null and starts - interval '24 hours' <= clock_timestamp() then return 'locked'; end if;
 if p_exam_id is null then
   delete from student_care_private.slot_exams where slot_id=p_slot_id;
 else
   perform 1 from student_care_private.exam_sets where id=p_exam_id and archived_at is null for share;
   if not found then return 'removed'; end if;
   insert into student_care_private.slot_exams(slot_id,exam_id) values(p_slot_id,p_exam_id)
   on conflict(slot_id) do update set exam_id=excluded.exam_id;
 end if;
 return 'saved';
end;
$$;
create or replace function public.start_slot_exam(p_slot_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; minutes integer; archived timestamptz; current_time_at timestamptz;
begin
 if not student_care_private.has_student_access() then return jsonb_build_object('status','denied'); end if;
 select s.starts_at,e.duration_minutes,e.archived_at into starts,minutes,archived from public.calendar_slots s
 join student_care_private.slot_exams x on x.slot_id=s.id join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id for update of s for share of e;
 if not found then return jsonb_build_object('status','none'); end if;
 perform 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid() for share;
 if not found then return jsonb_build_object('status','denied'); end if;
 if archived is not null then return jsonb_build_object('status','removed'); end if;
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
 select s.starts_at,e.id,e.title,e.questions,e.duration_minutes,e.archived_at into row_data
 from public.calendar_slots s left join student_care_private.slot_exams x on x.slot_id=s.id
 left join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id;
 if not found then return jsonb_build_object('status','denied'); end if;
 if admin then
   return jsonb_build_object('status','admin','archived',row_data.archived_at is not null,'exam_title',row_data.title,'duration_minutes',row_data.duration_minutes,'exam_id',row_data.id,'opens_at',row_data.starts_at-interval '24 hours',
     'submissions',(select coalesce(jsonb_agg(jsonb_build_object('name',p.display_name,'answers',t.answers,'submitted_at',t.submitted_at,'score',(select count(*) from jsonb_array_elements(row_data.questions) with ordinality as scored(question,ord) where student_care_private.exam_answer_correct(scored.question,t.answers->(scored.ord::int-1))))
       order by t.submitted_at),'[]'::jsonb) from student_care_private.exam_submissions t
       join public.profiles p on p.id=t.student_id where t.slot_id=p_slot_id),
     'questions',row_data.questions);
 end if;
 if row_data.id is null then return jsonb_build_object('status','none'); end if;
 if row_data.archived_at is not null then return jsonb_build_object('status','removed'); end if;
 select submitted_at into submitted from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=auth.uid();

   select deadline into deadline_at from student_care_private.exam_attempt_windows
   where slot_id=p_slot_id and student_id=auth.uid();
 return jsonb_build_object('duration_minutes',row_data.duration_minutes,'deadline',deadline_at,'server_now',statement_timestamp(),'title',row_data.title,'opens_at',row_data.starts_at-interval '24 hours','closes_at',row_data.starts_at,
   'status',case when submitted is not null then 'submitted' when now()>=row_data.starts_at then 'closed'
     when now()<row_data.starts_at-interval '24 hours' then 'early' when row_data.duration_minutes is not null and deadline_at is null then 'ready' when deadline_at <= statement_timestamp() then 'expired' else 'open' end,
   'questions',case when submitted is null and now()>=row_data.starts_at-interval '24 hours' and now()<row_data.starts_at and (coalesce(deadline_at > statement_timestamp(), row_data.duration_minutes is null))
     then (select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','choices',q->'choices','kind',q->>'kind') order by ord)
       from jsonb_array_elements(row_data.questions) with ordinality as e(q,ord)) else null end);
end;
$$;
create or replace function student_care_private.save_exam_attempt(p_slot_id uuid,p_answers jsonb,p_elapsed_ms jsonb)
returns text language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; expected integer; exam_questions jsonb; minutes integer; archived timestamptz; attempt_deadline timestamptz; learner uuid := auth.uid();
begin
 if not student_care_private.has_student_access() then return 'denied'; end if;
 select s.starts_at,jsonb_array_length(e.questions),e.duration_minutes,e.questions,e.archived_at into starts,expected,minutes,exam_questions,archived
 from public.calendar_slots s join student_care_private.slot_exams x on x.slot_id=s.id
 join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id for share of s,e;
 if not found then return 'denied'; end if;
 perform 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=learner for share;
 if not found then return 'denied'; end if;
 if archived is not null then return 'removed'; end if;
 if exists(select 1 from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=learner)
   then return 'submitted'; end if;
 if clock_timestamp()<starts-interval '24 hours' or clock_timestamp()>=starts then return 'closed'; end if;
 select deadline into attempt_deadline from student_care_private.exam_attempt_windows
   where slot_id=p_slot_id and student_id=learner;
 if minutes is not null and attempt_deadline is null then return 'not_started'; end if;
 if clock_timestamp() >= attempt_deadline then return 'closed'; end if;
 if jsonb_typeof(p_answers) is distinct from 'array' then return 'invalid'; end if;
 if jsonb_array_length(p_answers)<>expected or exists(
   select 1 from jsonb_array_elements(p_answers) with ordinality as a(answer,ord)
   where case when exam_questions->(a.ord::int-1)->>'kind' = 'grid'
     then jsonb_typeof(a.answer) <> 'string' or student_care_private.grid_number(a.answer#>>'{}') is null
     else jsonb_typeof(a.answer) <> 'number' or a.answer::text !~ '^[0-3]$' end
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
create or replace function student_care_private.can_download_exam_image(object_name text)
returns boolean language sql stable security definer set search_path=''
as $$
 select student_care_private.is_admin() or (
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
