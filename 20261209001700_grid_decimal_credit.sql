begin;

create or replace function student_care_private.exam_answer_correct(question jsonb,answer jsonb)
returns boolean language plpgsql immutable strict set search_path=''
as $$
declare submitted text := trim(answer#>>'{}');
        expected numeric[];
        actual numeric[];
        decimals integer;
        unit numeric;
        numerator numeric;
        truncated numeric;
        rounded numeric;
begin
 if question->>'kind' is distinct from 'grid' then
   return question->>'correct'=submitted;
 end if;
 expected := student_care_private.grid_number(question->>'correct');
 actual := student_care_private.grid_number(submitted);
 if expected is null or actual is null then return false; end if;
 if expected[1]*actual[2]=actual[1]*expected[2] then return true; end if;
 if submitted !~ '^[+-]?[0-9]*[.][0-9]+$' then return false; end if;
 decimals := length(rtrim(split_part(submitted,'.',2),'0'));
 if decimals < 3 then return false; end if;
 unit := power(10::numeric,decimals);
 numerator := expected[1]*unit;
 truncated := div(numerator,expected[2]);
 rounded := truncated + case when 2*abs(mod(numerator,expected[2])) >= expected[2]
   then sign(numerator) else 0 end;
 return actual[1]*unit in (truncated,rounded);
end;
$$;

commit;
