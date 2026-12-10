begin;

create function student_care_private.grid_entry_allowed(answer text)
returns boolean language sql immutable strict set search_path=''
as $$
 select trim(answer) ~ '^-?[0-9./]+$'
   and length(trim(answer)) <= case when left(trim(answer),1)='-' then 6 else 5 end
   and student_care_private.grid_number(answer) is not null;
$$;

revoke all on function student_care_private.grid_entry_allowed(text) from public,anon,authenticated;

create or replace function student_care_private.exam_answer_correct(question jsonb,answer jsonb)
returns boolean language plpgsql immutable strict set search_path=''
as $$
declare submitted text := trim(answer#>>'{}');
        expected numeric[];
        actual numeric[];
        denominator numeric;
        decimals integer;
        unit numeric;
        numerator numeric;
        truncated numeric;
        rounded numeric;
begin
 if question->>'kind' is distinct from 'grid' then
   return question->>'correct'=submitted;
 end if;
 if not student_care_private.grid_entry_allowed(submitted) then return false; end if;
 expected := student_care_private.grid_number(question->>'correct');
 actual := student_care_private.grid_number(submitted);
 if expected is null or actual is null then return false; end if;
 if expected[1]*actual[2]=actual[1]*expected[2] then return true; end if;

 -- Only repeating decimals can be entered as an approximation.
 if expected[2]=1 then return false; end if;
 denominator := div(expected[2],gcd(abs(expected[1]),expected[2]));
 while mod(denominator,2)=0 loop denominator:=div(denominator,2); end loop;
 while mod(denominator,5)=0 loop denominator:=div(denominator,5); end loop;
 if denominator=1 then return false; end if;
 if submitted !~ '^-?(0|[1-9][0-9]*)?[.][0-9]+$'
   or length(submitted) <> (case when left(submitted,1)='-' then 6 else 5 end) then return false; end if;

 decimals := length(split_part(submitted,'.',2));
 unit := power(10::numeric,decimals);
 numerator := expected[1]*unit;
 truncated := div(numerator,expected[2]);
 rounded := truncated + case when 2*abs(mod(numerator,expected[2])) >= expected[2]
   then sign(numerator) else 0 end;
 return actual[1]*unit in (truncated,rounded);
end;
$$;

create or replace function student_care_private.save_exam_attempt(p_slot_id uuid,p_answers jsonb,p_elapsed_ms jsonb)
returns text language plpgsql security definer set search_path=''
as $$
declare starts timestamptz; expected integer; exam_questions jsonb; minutes integer; archived timestamptz; attempt_deadline timestamptz; learner uuid := auth.uid();
begin
 if not student_care_private.has_student_access() then return 'denied'; end if;
 select s.starts_at,jsonb_array_length(e.questions),e.duration_minutes,e.questions,e.archived_at into starts,expected,minutes,exam_questions,archived
 from public.calendar_slots s join student_care_private.slot_exams x on x.slot_id=s.id
 join student_care_private.exam_sets e on e.id=x.exam_id where s.id=p_slot_id for share of s,e;
 if not found then return 'denied'; end if;
 perform 1 from student_care_private.seat_bookings where slot_id=p_slot_id and student_id=learner for share;
 if not found then return 'denied'; end if;
 if archived is not null then return 'removed'; end if;
 if exists(select 1 from student_care_private.exam_submissions where slot_id=p_slot_id and student_id=learner)
   then return 'submitted'; end if;
 if clock_timestamp()<starts-interval '24 hours' or clock_timestamp()>=starts then return 'closed'; end if;
 select deadline into attempt_deadline from student_care_private.exam_attempt_windows
   where slot_id=p_slot_id and student_id=learner;
 if minutes is not null and attempt_deadline is null then return 'not_started'; end if;
 if clock_timestamp() >= attempt_deadline then return 'closed'; end if;
 if jsonb_typeof(p_answers) is distinct from 'array' then return 'invalid'; end if;
 if jsonb_array_length(p_answers)<>expected or exists(
   select 1 from jsonb_array_elements(p_answers) with ordinality as a(answer,ord)
   where case when exam_questions->(a.ord::int-1)->>'kind' = 'grid'
     then jsonb_typeof(a.answer) <> 'string' or not student_care_private.grid_entry_allowed(a.answer#>>'{}')
     else jsonb_typeof(a.answer) <> 'number' or a.answer::text !~ '^[0-3]$' end
 ) then return 'invalid'; end if;
 if p_elapsed_ms is not null then
   if jsonb_typeof(p_elapsed_ms) <> 'array' then return 'invalid'; end if;
   if jsonb_array_length(p_elapsed_ms) <> expected or exists (
     select 1 from jsonb_array_elements(p_elapsed_ms) t
     where jsonb_typeof(t) <> 'number' or t::text !~ '^[0-9]{1,8}$'
   ) then return 'invalid'; end if;
   if (select sum(t::text::bigint) from jsonb_array_elements(p_elapsed_ms) t) > 86400000 then return 'invalid'; end if;
 end if;
 insert into student_care_private.exam_submissions(slot_id,student_id,answers,elapsed_ms)
 values(p_slot_id,learner,p_answers,p_elapsed_ms)
 on conflict(slot_id,student_id) do nothing;
 return 'submitted';
end;
$$;
commit;
