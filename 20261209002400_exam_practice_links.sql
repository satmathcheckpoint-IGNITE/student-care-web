begin;
create table student_care_private.exam_practice_links (
  source_id uuid primary key references student_care_private.exam_sets(id),
  practice_id uuid not null references student_care_private.exam_sets(id),
  question_map integer[] not null,
  check (source_id <> practice_id)
);
alter table student_care_private.exam_practice_links enable row level security;
revoke all on student_care_private.exam_practice_links from public, anon, authenticated;

create function public.admin_exam_practice_link(p_source uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('practice_id',l.practice_id,'question_map',l.question_map)
  from student_care_private.exam_practice_links l
  join student_care_private.exam_sets e on e.id=l.practice_id and e.archived_at is null
  where l.source_id=p_source and student_care_private.is_admin();
$$;

create function public.admin_save_exam_practice_link(p_source uuid, p_practice uuid, p_map integer[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare source_count integer; practice_count integer;
begin
  if not student_care_private.is_admin() or p_source = p_practice then return false; end if;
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
revoke all on function public.admin_exam_practice_link(uuid), public.admin_save_exam_practice_link(uuid,uuid,integer[]) from public, anon;
grant execute on function public.admin_exam_practice_link(uuid), public.admin_save_exam_practice_link(uuid,uuid,integer[]) to authenticated;
commit;
