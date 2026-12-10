begin;

create function public.admin_exam_images(p_offset integer default 0)
returns table(path text,bytes bigint,uploaded_at timestamptz)
language sql stable security definer set search_path=''
as $$
 select o.name,(o.metadata->>'size')::bigint,o.created_at
 from storage.objects o
 where student_care_private.is_admin()
   and o.bucket_id='exam-images'
   and o.name ~ '^[0-9a-f-]{36}[.](png|jpg|webp)$'
 order by o.created_at desc,o.name
 limit 25 offset greatest(coalesce(p_offset,0),0);
$$;

revoke all on function public.admin_exam_images(integer) from public,anon;
grant execute on function public.admin_exam_images(integer) to authenticated;

commit;
