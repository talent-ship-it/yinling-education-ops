-- Unlocked drafts may hold lessons whose branch is still unknown. Every other status keeps the strict check.
-- Mirrors nameKey in lib/jiaowubao-completed-lesson-reconciliation.ts.
create function internal.jiaowubao_payroll_source_name_key(p_name text)
returns text language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(normalize(coalesce(p_name, ''), NFKC),
    '[\s\u1680\u2028\u2029\uFEFF]+', ' ', 'g')) collate "und-x-icu")
$$;
revoke all on function internal.jiaowubao_payroll_source_name_key(text) from public, anon, authenticated;

do $patch$
declare
  definition text;
  patch record;
begin
  definition := pg_get_functiondef('internal.assert_jiaowubao_payroll_source_summary(jsonb,jsonb,jsonb)'::regprocedure);
  for patch in
    select * from (values
      ($needle$  submitted_keys text[];$needle$,
       $replacement$  submitted_keys text[];
  draft_calendars text[];
  branchless_draft boolean := false;$replacement$),
      ($needle$  for source_event in$needle$,
       $replacement$  if p_summary ->> 'status' = '需核对' then
    select coalesce(array_agg(distinct lesson.item ->> 'calendarId'), array[]::text[]),
           coalesce(bool_or(lesson.item ->> 'branchId' = '~'), false)
      into draft_calendars, branchless_draft
    from jsonb_array_elements(p_summary -> 'lines') line(value)
    join internal.jiaowubao_completed_lesson_snapshot_items lesson
      on lesson.run_id = current_pointer.run_id
     and lesson.source_key = line.value ->> 'sourceKey';
  end if;
  for source_event in$replacement$),
      ($needle$    if source_event.resolved_id is distinct from teacher_id then$needle$,
       $replacement$    -- The app leaves unresolved lessons out of a branchless draft and blocks its lock.
    -- A submitted lesson with no role resolved to this teacher still fails the key check below.
    if branchless_draft and (source_event.resolved_id is distinct from teacher_id
       or not (source_event.calendar_id = any(draft_calendars))) then
      continue;
    end if;
    if source_event.resolved_id is distinct from teacher_id then$replacement$),
      ($needle$             lesson.item ->> 'branchId' = '~'$needle$,
       $replacement$             (lesson.item ->> 'branchId' = '~' and not branchless_draft)$replacement$),
      ($needle$and lesson_teacher ->> 'name' is not distinct from schedule_teacher ->> 'name'$needle$,
       $replacement$and (lesson_teacher ->> 'name' is not distinct from schedule_teacher ->> 'name'
                     or (branchless_draft
                       and internal.jiaowubao_payroll_source_name_key(lesson_teacher ->> 'name')
                         = internal.jiaowubao_payroll_source_name_key(schedule_teacher ->> 'name')))$replacement$)
    ) anchors(needle, replacement)
  loop
    if length(definition) - length(replace(definition, patch.needle, '')) <> length(patch.needle) then
      raise exception 'branchless_payroll_draft_anchor_missing: %', patch.needle;
    end if;
    definition := replace(definition, patch.needle, patch.replacement);
  end loop;
  execute definition;
end;
$patch$;
