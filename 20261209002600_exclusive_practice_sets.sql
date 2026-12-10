begin;

create or replace function public.admin_save_exam_practice_link(p_source uuid, p_practice uuid, p_map integer[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare source_count integer; practice_count integer;
begin
  if not student_care_private.is_admin() or p_source = p_practice then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('exam-role:' || p_practice::text,0));
  if exists (select 1 from student_care_private.slot_exams where exam_id=p_practice) then return false; end if;
  perform 1 from student_care_private.exam_sets
    where id in (p_source,p_practice) order by id for share;
  select jsonb_array_length(questions) into source_count
    from student_care_private.exam_sets where id=p_source and archived_at is null;
  select jsonb_array_length(questions) into practice_count
    from student_care_private.exam_sets where id=p_practice and archived_at is null;
  if source_count is null or practice_count is null or p_map is null
     or array_ndims(p_map) is distinct from 1 or array_lower(p_map,1) <> 1
     or cardinality(p_map) <> source_count
     or (select count(distinct n) from unnest(p_map) as position(n) where n between 1 and practice_count) <> source_count
  then return false; end if;
  insert into student_care_private.exam_practice_links (source_id,practice_id,question_map)
    values (p_source,p_practice,p_map)
    on conflict (source_id) do update set practice_id=excluded.practice_id, question_map=excluded.question_map;
  return true;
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
   perform pg_advisory_xact_lock(hashtextextended('exam-role:' || p_exam_id::text,0));
   if exists (
     select 1 from student_care_private.exam_practice_links link
     join student_care_private.exam_sets source on source.id=link.source_id and source.archived_at is null
     where link.practice_id=p_exam_id
   ) then return 'practice_only'; end if;
   perform 1 from student_care_private.exam_sets where id=p_exam_id and archived_at is null for share;
   if not found then return 'removed'; end if;
   insert into student_care_private.slot_exams(slot_id,exam_id) values(p_slot_id,p_exam_id)
   on conflict(slot_id) do update set exam_id=excluded.exam_id;
 end if;
 return 'saved';
end;
$$;

commit;

