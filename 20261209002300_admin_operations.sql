begin;
create table student_care_private.slot_owners (
  slot_id uuid primary key references public.calendar_slots on delete cascade,
  names text[] not null
);
create table student_care_private.exam_acknowledgments (
  slot_id uuid not null,
  student_id uuid not null,
  acknowledged_at timestamptz not null default now(),
  acknowledged_by uuid not null,
  primary key (slot_id, student_id),
  foreign key (slot_id, student_id) references student_care_private.exam_submissions on delete cascade
);
alter table student_care_private.slot_owners enable row level security;
alter table student_care_private.exam_acknowledgments enable row level security;
revoke all on student_care_private.slot_owners, student_care_private.exam_acknowledgments from public, anon, authenticated;

create function public.admin_slot_owners(p_start timestamptz, p_end timestamptz)
returns table(slot_id uuid, names text[])
language sql stable security definer set search_path = '' as $$
  select o.slot_id, o.names from student_care_private.slot_owners o
  join public.calendar_slots s on s.id = o.slot_id
  where student_care_private.is_admin() and s.starts_at >= p_start and s.starts_at < p_end;
$$;

create function public.admin_save_slot_owners(p_slot uuid, p_names text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare names text[];
begin
  if not student_care_private.is_admin() or length(coalesce(p_names, '')) > 300 then return false; end if;
  select coalesce(array_agg(name order by ord), array[]::text[]) into names
  from (select trim(value) as name, min(position) as ord
        from regexp_split_to_table(coalesce(p_names,''), ',') with ordinality t(value,position)
        where trim(value) <> '' group by trim(value)) normalized;
  insert into student_care_private.slot_owners(slot_id, names)
  values (p_slot, names) on conflict (slot_id) do update set names = excluded.names;
  return true;
end;
$$;

create function public.admin_operations_today()
returns jsonb language sql stable security definer set search_path = '' as $$
  with today as (select (now() at time zone 'Asia/Bangkok')::date as day)
  select jsonb_build_object('day', d.day, 'rounds', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'title', s.lesson_title, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'owners', coalesce(to_jsonb(o.names), '[]'::jsonb), 'exam_title', e.title,
      'questions', coalesce(jsonb_array_length(e.questions),0),
      'students', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.display_name, 'mode', b.attendance_mode,
          'submitted_at', sub.submitted_at, 'acknowledged_at', a.acknowledged_at,
          'before_cutoff', sub.submitted_at < ((d.day + time '16:30') at time zone 'Asia/Bangkok'),
          'correct', case when sub.submitted_at is not null then (
            select jsonb_agg(coalesce(student_care_private.exam_answer_correct(q.question,sub.answers->(q.ord::int-1)),false) order by q.ord)
            from jsonb_array_elements(e.questions) with ordinality q(question,ord)
          ) end
        ) order by p.display_name, p.id)
        from student_care_private.seat_bookings b join public.profiles p on p.id = b.student_id
        left join student_care_private.exam_submissions sub on sub.slot_id = b.slot_id and sub.student_id = b.student_id
        left join student_care_private.exam_acknowledgments a on a.slot_id = b.slot_id and a.student_id = b.student_id
        where b.slot_id = s.id
      ), '[]'::jsonb)
    ) order by s.starts_at)
    from public.calendar_slots s
    left join student_care_private.slot_owners o on o.slot_id = s.id
    left join student_care_private.slot_exams x on x.slot_id = s.id
    left join student_care_private.exam_sets e on e.id = x.exam_id
    where s.starts_at >= (d.day::timestamp at time zone 'Asia/Bangkok')
      and s.starts_at < ((d.day+1)::timestamp at time zone 'Asia/Bangkok')
  ), '[]'::jsonb))
  from today d where student_care_private.is_admin();
$$;

create function public.admin_acknowledge_exam(p_slot uuid, p_student uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not student_care_private.is_admin() then return false; end if;
  if not exists (
    select 1 from student_care_private.exam_submissions t
    join public.calendar_slots s on s.id = t.slot_id
    where t.slot_id = p_slot and t.student_id = p_student
      and (s.starts_at at time zone 'Asia/Bangkok')::date = (now() at time zone 'Asia/Bangkok')::date
  ) then return false; end if;
  insert into student_care_private.exam_acknowledgments (slot_id, student_id, acknowledged_by)
  values (p_slot, p_student, auth.uid()) on conflict do nothing;
  return true;
end;
$$;

revoke all on function public.admin_slot_owners(timestamptz,timestamptz), public.admin_save_slot_owners(uuid,text),
  public.admin_operations_today(), public.admin_acknowledge_exam(uuid,uuid) from public, anon;
grant execute on function public.admin_slot_owners(timestamptz,timestamptz), public.admin_save_slot_owners(uuid,text),
  public.admin_operations_today(), public.admin_acknowledge_exam(uuid,uuid) to authenticated;
commit;
