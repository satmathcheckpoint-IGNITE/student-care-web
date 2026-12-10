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
    'pending_practice', case when paper_end >= today then (
      select count(*) from student_care_private.exam_practice_assignments
      where student_id = (select auth.uid()) and submitted_at is null
    ) else 0 end
  ) from access;
$$;
commit;
