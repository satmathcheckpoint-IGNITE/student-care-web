begin;

create function student_care_private.grid_number(answer text)
returns numeric[] language plpgsql immutable strict set search_path=''
as $$
declare value text := trim(answer); denominator numeric;
begin
 if length(value) > 32 then return null; end if;
 if value ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)$' then
   return array[value::numeric,1::numeric];
 end if;
 if value ~ '^[+-]?[0-9]+ */ *[0-9]+$' then
   denominator := trim(split_part(value,'/',2))::numeric;
   if denominator <> 0 then return array[trim(split_part(value,'/',1))::numeric,denominator]; end if;
 end if;
 return null;
end;
$$;

create function student_care_private.exam_answer_correct(question jsonb,answer jsonb)
returns boolean language sql immutable strict set search_path=''
as $$
 select case when question->>'kind'='grid' then a.parts[1]*b.parts[2] = b.parts[1]*a.parts[2]
   else question->>'correct'=answer#>>'{}' end
 from (select student_care_private.grid_number(question->>'correct') as parts) a,
      (select student_care_private.grid_number(answer#>>'{}') as parts) b;
$$;

create function public.admin_create_rich_exam(p_title text,p_questions jsonb,p_minutes integer)
returns uuid language plpgsql security definer set search_path=''
as $$
declare question jsonb; result uuid;
begin
 if not student_care_private.is_admin() then raise exception 'admin_required'; end if;
 if jsonb_typeof(p_questions) is distinct from 'array' then raise exception 'invalid_questions'; end if;
 if jsonb_array_length(p_questions) not between 1 and 50 then raise exception 'invalid_questions'; end if;
 for question in select value from jsonb_array_elements(p_questions) loop
   if coalesce(question->>'kind','') not in ('choice','grid')
      or jsonb_typeof(question->'prompt') is distinct from 'string'
      or coalesce(length(trim(question->>'prompt')),0) not between 1 and 8000
      or jsonb_typeof(question->'tags') is distinct from 'array' then raise exception 'invalid_question'; end if;
   if jsonb_array_length(question->'tags') > 10 or exists (
     select 1 from jsonb_array_elements(question->'tags') t
     where jsonb_typeof(t) <> 'string' or length(trim(t#>>'{}')) not between 1 and 60
   ) then raise exception 'invalid_tags'; end if;
   if question->>'kind'='grid' then
     if student_care_private.grid_number(question->>'correct') is null then raise exception 'invalid_grid_answer'; end if;
   else
     if jsonb_typeof(question->'choices') is distinct from 'array'
       or coalesce(question->>'correct','') !~ '^[0-3]$' then raise exception 'invalid_choices'; end if;
     if jsonb_array_length(question->'choices') <> 4 or exists (
       select 1 from jsonb_array_elements(question->'choices') c
       where jsonb_typeof(c) <> 'string' or length(trim(c#>>'{}')) not between 1 and 8000
     ) then raise exception 'invalid_choices'; end if;
   end if;
 end loop;
 insert into student_care_private.exam_sets(title,questions,duration_minutes)
 values(trim(p_title),p_questions,p_minutes) returning id into result;
 return result;
end;
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('exam-images','exam-images',false,5242880,array['image/png','image/jpeg','image/webp']);

create function student_care_private.can_download_exam_image(object_name text)
returns boolean language sql stable security definer set search_path=''
as $$
 select student_care_private.is_admin() or (
   student_care_private.has_student_access() and exists (
     select 1 from student_care_private.seat_bookings b
     join public.calendar_slots s on s.id=b.slot_id
     join student_care_private.slot_exams x on x.slot_id=s.id
     join student_care_private.exam_sets e on e.id=x.exam_id
     left join student_care_private.exam_attempt_windows w on w.slot_id=s.id and w.student_id=b.student_id
     where b.student_id=auth.uid()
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

create policy exam_image_admin_upload on storage.objects for insert to authenticated
with check (bucket_id='exam-images' and student_care_private.is_admin()
  and name ~ '^[0-9a-f-]{36}[.](png|jpg|webp)$');
create policy exam_image_authorized_download on storage.objects for select to authenticated
using (bucket_id='exam-images' and storage.allow_only_operation('storage.object.get_authenticated')
  and student_care_private.can_download_exam_image(name));

revoke all on function student_care_private.grid_number(text),student_care_private.exam_answer_correct(jsonb,jsonb),
 student_care_private.can_download_exam_image(text),public.admin_create_rich_exam(text,jsonb,integer) from public,anon;
grant execute on function student_care_private.can_download_exam_image(text),public.admin_create_rich_exam(text,jsonb,integer) to authenticated;
create or replace function public.slot_exam(p_slot_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare row_data record; submitted timestamptz; deadline_at timestamptz; admin boolean := student_care_private.is_admin();
begin
 if not admin and not exists (
   select 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid()
 ) then return jsonb_build_object('status','denied'); end if;
 if not admin and not student_care_private.has_student_access() then return jsonb_build_object('status','denied'); end if;
 select s.starts_at,e.id,e.title,e.questions,e.duration_minutes into row_data
 from public.calendar_slots s left join student_care_private.slot_exams x on x.slot_id=s.id
 left join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id;
 if not found then return jsonb_build_object('status','denied'); end if;
 if admin then
   return jsonb_build_object('status','admin','duration_minutes',row_data.duration_minutes,'exam_id',row_data.id,'opens_at',row_data.starts_at-interval '24 hours',
     'submissions',(select coalesce(jsonb_agg(jsonb_build_object('name',p.display_name,'answers',t.answers,'submitted_at',t.submitted_at,'score',(select count(*) from jsonb_array_elements(row_data.questions) with ordinality as scored(question,ord) where student_care_private.exam_answer_correct(scored.question,t.answers->(scored.ord::int-1))))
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
     then (select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','choices',q->'choices','kind',q->>'kind') order by ord)
       from jsonb_array_elements(row_data.questions) with ordinality as e(q,ord)) else null end);
end;
$$;
create or replace function student_care_private.save_exam_attempt(p_slot_id uuid,p_answers jsonb,p_elapsed_ms jsonb)
returns text language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; expected integer; exam_questions jsonb; minutes integer; attempt_deadline timestamptz; learner uuid := auth.uid();
begin
 if not student_care_private.has_student_access() then return 'denied'; end if;
 select s.starts_at,jsonb_array_length(e.questions),e.duration_minutes,e.questions into starts,expected,minutes,exam_questions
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
create or replace function public.slot_exam_timing(p_slot_id uuid)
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
       and student_care_private.exam_answer_correct(q.question,t.answers->(q.ordinality::int-1))
   ) a;
 end if;
 return jsonb_build_object('own_ms',own_times,'average_ms',averages,'count',jsonb_array_length(exam.questions));
end;
$$;
commit;
