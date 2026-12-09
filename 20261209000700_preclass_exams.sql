begin;

create table student_care_private.exam_sets (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  questions jsonb not null,
  created_at timestamptz not null default now()
);
create table student_care_private.slot_exams (
  slot_id uuid primary key references public.calendar_slots(id),
  exam_id uuid not null references student_care_private.exam_sets(id)
);
create table student_care_private.exam_submissions (
  slot_id uuid not null references student_care_private.slot_exams(slot_id),
  student_id uuid not null references public.profiles(id),
  answers jsonb not null,
  submitted_at timestamptz not null default clock_timestamp(),
  primary key (slot_id, student_id)
);

alter table student_care_private.exam_sets enable row level security;
alter table student_care_private.slot_exams enable row level security;
alter table student_care_private.exam_submissions enable row level security;
revoke all on student_care_private.exam_sets, student_care_private.slot_exams,
  student_care_private.exam_submissions from public, anon, authenticated;

create function student_care_private.keep_open_exam_time()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.starts_at is distinct from old.starts_at
    and clock_timestamp() >= old.starts_at - interval '24 hours'
    and exists(select 1 from student_care_private.slot_exams where slot_id=old.id) then
   raise exception 'exam_already_open';
 end if;
 return new;
end;
$$;
revoke all on function student_care_private.keep_open_exam_time() from public;
create trigger calendar_slots_keep_open_exam_time before update of starts_at on public.calendar_slots
for each row execute function student_care_private.keep_open_exam_time();

create function public.admin_exam_sets()
returns table(id uuid,title text,question_count integer)
language sql stable security definer set search_path=''
as $$
 select e.id,e.title,jsonb_array_length(e.questions) from student_care_private.exam_sets e
 where student_care_private.is_admin() order by e.created_at desc;
$$;

create function public.admin_create_exam(p_title text,p_questions jsonb)
returns uuid language plpgsql security definer set search_path=''
as $$
declare q jsonb; result uuid;
begin
 if not student_care_private.is_admin() then raise exception 'admin_required'; end if;
 if jsonb_typeof(p_questions) is distinct from 'array' then raise exception 'invalid_questions'; end if;
 if jsonb_array_length(p_questions) not between 1 and 50 then raise exception 'invalid_questions'; end if;
 for q in select value from jsonb_array_elements(p_questions) loop
   if coalesce(length(trim(q->>'prompt')),0) not between 1 and 2000
     or jsonb_typeof(q->'choices') is distinct from 'array'
     or coalesce(q->>'correct','') !~ '^[0-3]$' then raise exception 'invalid_question'; end if;
   if jsonb_array_length(q->'choices') <> 4 or exists (
      select 1 from jsonb_array_elements(q->'choices') c
      where jsonb_typeof(c) <> 'string' or length(trim(c#>>'{}')) not between 1 and 500
   ) then raise exception 'invalid_choices'; end if;
 end loop;
 insert into student_care_private.exam_sets(title,questions) values(trim(p_title),p_questions) returning id into result;
 return result;
end;
$$;

create function public.admin_attach_exam(p_slot_id uuid,p_exam_id uuid)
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
   insert into student_care_private.slot_exams(slot_id,exam_id) values(p_slot_id,p_exam_id)
   on conflict(slot_id) do update set exam_id=excluded.exam_id;
 end if;
 return 'saved';
end;
$$;

create function public.slot_exam(p_slot_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare row_data record; submitted timestamptz; admin boolean := student_care_private.is_admin();
begin
 if not admin and not exists (
   select 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid()
 ) then return jsonb_build_object('status','denied'); end if;
 if not admin and not student_care_private.has_student_access() then return jsonb_build_object('status','denied'); end if;
 select s.starts_at,e.id,e.title,e.questions into row_data
 from public.calendar_slots s left join student_care_private.slot_exams x on x.slot_id=s.id
 left join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id;
 if not found then return jsonb_build_object('status','denied'); end if;
 if admin then
   return jsonb_build_object('status','admin','exam_id',row_data.id,'opens_at',row_data.starts_at-interval '24 hours',
     'submissions',(select coalesce(jsonb_agg(jsonb_build_object('name',p.display_name,'answers',t.answers,'submitted_at',t.submitted_at)
       order by t.submitted_at),'[]'::jsonb) from student_care_private.exam_submissions t
       join public.profiles p on p.id=t.student_id where t.slot_id=p_slot_id),
     'questions',row_data.questions);
 end if;
 if row_data.id is null then return jsonb_build_object('status','none'); end if;
 select submitted_at into submitted from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=auth.uid();
 return jsonb_build_object('title',row_data.title,'opens_at',row_data.starts_at-interval '24 hours','closes_at',row_data.starts_at,
   'status',case when submitted is not null then 'submitted' when now()>=row_data.starts_at then 'closed'
     when now()<row_data.starts_at-interval '24 hours' then 'early' else 'open' end,
   'questions',case when submitted is null and now()>=row_data.starts_at-interval '24 hours' and now()<row_data.starts_at
     then (select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','choices',q->'choices') order by ord)
       from jsonb_array_elements(row_data.questions) with ordinality as e(q,ord)) else null end);
end;
$$;

create function public.submit_slot_exam(p_slot_id uuid,p_answers jsonb)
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
 insert into student_care_private.exam_submissions(slot_id,student_id,answers) values(p_slot_id,learner,p_answers)
 on conflict(slot_id,student_id) do nothing;
 return 'submitted';
end;
$$;

revoke all on function public.admin_exam_sets(),public.admin_create_exam(text,jsonb),
 public.admin_attach_exam(uuid,uuid),public.slot_exam(uuid),public.submit_slot_exam(uuid,jsonb) from public,anon;
grant execute on function public.admin_exam_sets(),public.admin_create_exam(text,jsonb),
 public.admin_attach_exam(uuid,uuid),public.slot_exam(uuid),public.submit_slot_exam(uuid,jsonb) to authenticated;

commit;
