begin;

create table student_care_private.exam_image_titles (
  object_id uuid primary key,
  title text not null check (length(title) between 1 and 120)
);
alter table student_care_private.exam_image_titles enable row level security;
revoke all on student_care_private.exam_image_titles from public,anon,authenticated;

create function public.admin_search_exam_images(p_query text default '',p_offset integer default 0)
returns table(path text,bytes bigint,uploaded_at timestamptz,image_title text)
language sql stable security definer set search_path=''
as $$
 select o.name,(o.metadata->>'size')::bigint,o.created_at,t.title
 from storage.objects o
 left join student_care_private.exam_image_titles t on t.object_id=o.id
 where student_care_private.is_admin()
   and o.bucket_id='exam-images'
   and o.name ~ '^[0-9a-f-]{36}[.](png|jpg|webp)$'
   and (coalesce(trim(p_query),'')='' or strpos(lower(t.title),lower(trim(p_query)))>0)
 order by o.created_at desc,o.name
 limit 25 offset greatest(coalesce(p_offset,0),0);
$$;

create function public.admin_name_exam_image(p_path text,p_title text)
returns text language plpgsql security definer set search_path=''
as $$
declare target uuid; display_title text := coalesce(trim(p_title),'');
begin
 if not student_care_private.is_admin() then return 'denied'; end if;
 if length(display_title)>120 then return 'invalid'; end if;
 select o.id into target from storage.objects o
 where o.bucket_id='exam-images' and o.name=p_path and o.name ~ '^[0-9a-f-]{36}[.](png|jpg|webp)$';
 if not found then return 'missing'; end if;
 if display_title='' then
   delete from student_care_private.exam_image_titles where object_id=target;
 else
   insert into student_care_private.exam_image_titles(object_id,title)
   values(target,display_title) on conflict(object_id) do update set title=excluded.title;
 end if;
 return 'saved';
end;
$$;

revoke all on function public.admin_search_exam_images(text,integer), public.admin_name_exam_image(text,text) from public,anon;
grant execute on function public.admin_search_exam_images(text,integer), public.admin_name_exam_image(text,text) to authenticated;

commit;
