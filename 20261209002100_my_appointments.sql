begin;

create function public.my_appointments()
returns table (
  title text, starts_at timestamptz, ends_at timestamptz,
  location text, attendance_mode text, cancelled boolean
)
language sql stable security definer set search_path = ''
as $$
  with student as (
    select p.id
    from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'student'
      and (select student_care_private.has_student_access())
  )
  select s.lesson_title, s.starts_at, s.ends_at, null::text, b.attendance_mode, false
  from student_care_private.seat_bookings b
  join student u on u.id = b.student_id
  join public.calendar_slots s on s.id = b.slot_id
  union all
  select s.lesson_title, s.starts_at, s.ends_at, null::text, b.attendance_mode, true
  from student_care_private.cancelled_seat_bookings b
  join student u on u.id = b.student_id
  join public.calendar_slots s on s.id = b.slot_id
  union all
  select a.title, a.starts_at, null::timestamptz, a.location, null::text, a.status = 'cancelled'
  from public.appointments a
  join student u on u.id = a.student_id;
$$;

revoke all on function public.my_appointments() from public, anon, authenticated;
grant execute on function public.my_appointments() to authenticated;

commit;
