begin;
create table student_care_private.booking_reminder_log (
  student_id uuid not null,
  booking_day date not null,
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (student_id, booking_day)
);
alter table student_care_private.booking_reminder_log enable row level security;
revoke all on student_care_private.booking_reminder_log from public, anon, authenticated;

create function public.booking_reminder_queue()
returns table(student_id uuid, booking_day date)
language sql stable security definer set search_path='' as $$
  select b.student_id,b.booking_day
  from student_care_private.seat_bookings b
  join public.calendar_slots s on s.id=b.slot_id
  join auth.users u on u.id=b.student_id
  where b.booking_day=(now() at time zone 'Asia/Bangkok')::date
    and (now() at time zone 'Asia/Bangkok')::time >= time '08:00'
    and (now() at time zone 'Asia/Bangkok')::time < time '09:00'
    and s.starts_at>now() and u.email_confirmed_at is not null and u.email is not null
    and not exists(select 1 from student_care_private.booking_reminder_log l
      where l.student_id=b.student_id and l.booking_day=b.booking_day)
  order by s.starts_at,b.student_id;
$$;

create function public.claim_booking_reminder(p_student uuid,p_day date)
returns jsonb language sql security definer set search_path='' as $$
  with reminder as materialized (
    select b.student_id,b.booking_day,u.email,b.attendance_mode,s.lesson_title,s.starts_at,s.ends_at
    from student_care_private.seat_bookings b
    join public.calendar_slots s on s.id=b.slot_id
    join auth.users u on u.id=b.student_id
    join public.booking_reminder_queue() q on q.student_id=b.student_id and q.booking_day=b.booking_day
    where b.student_id=p_student and b.booking_day=p_day
    for update of b
  ), claimed as (
    insert into student_care_private.booking_reminder_log(student_id,booking_day)
    select r.student_id,r.booking_day from reminder r
    on conflict do nothing returning student_id,booking_day
  )
  select to_jsonb(r) from reminder r join claimed c using(student_id,booking_day);
$$;

create function public.confirm_booking_reminder(p_student uuid,p_day date)
returns void language sql security definer set search_path='' as $$
  update student_care_private.booking_reminder_log set sent_at=coalesce(sent_at,now())
  where student_id=p_student and booking_day=p_day;
$$;

revoke all on function public.booking_reminder_queue(),public.claim_booking_reminder(uuid,date),
  public.confirm_booking_reminder(uuid,date) from public,anon,authenticated;
grant execute on function public.booking_reminder_queue(),public.claim_booking_reminder(uuid,date),
  public.confirm_booking_reminder(uuid,date) to service_role;
commit;
