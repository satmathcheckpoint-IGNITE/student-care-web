begin;

create function public.admin_search_exam_image_usage(p_query text default '', p_offset integer default 0)
returns table(path text, bytes bigint, uploaded_at timestamptz, image_title text, usage_count bigint, usage jsonb)
language sql stable security definer set search_path = ''
as $$
  with images as materialized (
    select * from public.admin_search_exam_images(p_query, p_offset)
  ), exam_references as (
    select m.parts[1] as path, e.id, e.title, e.archived_at is not null as archived,
      q.number, f.choice, count(*) as occurrences
    from student_care_private.exam_sets e
    cross join lateral jsonb_array_elements(e.questions) with ordinality as q(question, number)
    cross join lateral (
      select q.question->>'prompt' as content, 0::bigint as choice
      union all
      select c.content, c.choice
      from jsonb_array_elements_text(coalesce(q.question->'choices', '[]'::jsonb))
        with ordinality as c(content, choice)
    ) f
    cross join lateral regexp_matches(f.content, '\[\[image:([0-9a-f-]{36}[.](?:png|jpg|webp))\|[^\]\n]*\]\]', 'g') m(parts)
    join images i on i.path = m.parts[1]
    where (select student_care_private.is_admin())
    group by m.parts[1], e.id, e.title, e.archived_at, q.number, f.choice
  )
  select i.path, i.bytes, i.uploaded_at, i.image_title,
    coalesce(sum(r.occurrences), 0)::bigint,
    coalesce(jsonb_agg(jsonb_build_object(
      'title', r.title, 'archived', r.archived, 'question', r.number,
      'choice', r.choice, 'count', r.occurrences
    ) order by r.archived, r.title, r.id, r.number, r.choice)
    filter (where r.id is not null), '[]'::jsonb)
  from images i
  left join exam_references r on r.path = i.path
  group by i.path, i.bytes, i.uploaded_at, i.image_title
  order by i.uploaded_at desc, i.path;
$$;

revoke all on function public.admin_search_exam_image_usage(text, integer) from public, anon;
grant execute on function public.admin_search_exam_image_usage(text, integer) to authenticated;

commit;
