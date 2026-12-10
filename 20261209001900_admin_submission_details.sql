begin;
create or replace function public.slot_exam(p_slot_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare row_data record; submitted timestamptz; deadline_at timestamptz; admin boolean := student_care_private.is_admin();
begin
 if not admin and not exists (
   select 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=auth.uid()
 ) then return jsonb_build_object('status','denied'); end if;
 if not admin and not student_care_private.has_student_access() then return jsonb_build_object('status','denied'); end if;
 select s.starts_at,e.id,e.title,e.questions,e.duration_minutes,e.archived_at into row_data
 from public.calendar_slots s left join student_care_private.slot_exams x on x.slot_id=s.id
 left join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id;
 if not found then return jsonb_build_object('status','denied'); end if;
 if admin then
   return jsonb_build_object('status','admin','archived',row_data.archived_at is not null,'exam_title',row_data.title,'duration_minutes',row_data.duration_minutes,'exam_id',row_data.id,'opens_at',row_data.starts_at-interval '24 hours',
     'submissions',(select coalesce(jsonb_agg(jsonb_build_object(
       'name',p.display_name,'answers',t.answers,'elapsed_ms',t.elapsed_ms,'submitted_at',t.submitted_at,
       'score',review.score,'correct_by_question',review.correct_by_question) order by t.submitted_at),'[]'::jsonb)
       from student_care_private.exam_submissions t join public.profiles p on p.id=t.student_id
       cross join lateral (
         select count(*) filter (where checks.correct) as score,
           jsonb_agg(checks.correct order by checks.ord) as correct_by_question
         from (
           select ord,coalesce(student_care_private.exam_answer_correct(question,t.answers->(ord::int-1)),false) as correct
           from jsonb_array_elements(row_data.questions) with ordinality as q(question,ord)
         ) checks
       ) review where t.slot_id=p_slot_id),

     'questions',row_data.questions);
 end if;
 if row_data.id is null then return jsonb_build_object('status','none'); end if;
 if row_data.archived_at is not null then return jsonb_build_object('status','removed'); end if;
 select submitted_at into submitted from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=auth.uid();

   select deadline into deadline_at from student_care_private.exam_attempt_windows
   where slot_id=p_slot_id and student_id=auth.uid();
 return jsonb_build_object('duration_minutes',row_data.duration_minutes,'deadline',deadline_at,'server_now',statement_timestamp(),'title',row_data.title,'opens_at',row_data.starts_at-interval '24 hours','closes_at',row_data.starts_at,
   'status',case when submitted is not null then 'submitted' when now()>=row_data.starts_at then 'closed'
     when now()<row_data.starts_at-interval '24 hours' then 'early' when row_data.duration_minutes is not null and deadline_at is null then 'ready' when deadline_at <= statement_timestamp() then 'expired' else 'open' end,
   'questions',case when submitted is null and now()>=row_data.starts_at-interval '24 hours' and now()<row_data.starts_at and (coalesce(deadline_at > statement_timestamp(), row_data.duration_minutes is null))
     then (select jsonb_agg(jsonb_build_object('prompt',q->>'prompt','choices',q->'choices','kind',q->>'kind') order by ord)
       from jsonb_array_elements(row_data.questions) with ordinality as e(q,ord)) else null end);
end;
$$;
commit;
