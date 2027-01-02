-- Payroll saves check every lesson by calendar; without this index each check scans the whole month.
create index jiaowubao_completed_lesson_items_calendar_idx
  on internal.jiaowubao_completed_lesson_snapshot_items (run_id, (item ->> 'calendarId'));

-- Same result as before, but each distinct teacher identity is matched once instead of once per lesson.
create or replace function internal.jiaowubao_payroll_source_role_index(p_run_id uuid, p_revision text, p_teachers jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  with roster as materialized (
    select profile.value ->> 'id' as teacher_id,
      internal.jiaowubao_payroll_name_keys(profile.value ->> 'name') as name_keys,
      array(
        select distinct source_id.value
        from pg_catalog.unnest(array[
          profile.value ->> 'jwbSourceRow',
          profile.value #>> '{jiaowubaoOpenApi,sourceId}',
          profile.value #>> '{historicalJwbSnapshot,currentAggregate,jwbSourceRow}',
          profile.value #>> '{historicalJwbSnapshot,retained,jwbSourceRow}'
        ]) source_id(value)
        where source_id.value ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'
      ) as source_ids
    from pg_catalog.jsonb_array_elements(p_teachers) profile(value)
    where profile.value ->> 'id' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$'
      and nullif(pg_catalog.btrim(profile.value ->> 'name'), '') is not null
  ), roles as materialized (
    select event_row.calendar_id, event_row.event, role.value as teacher,
      role.ordinality as role_index,
      pg_catalog.jsonb_build_array(role.value ->> 'id', role.value ->> 'name') as identity
    from internal.jiaowubao_completed_lesson_snapshot_schedule_events event_row
    cross join lateral pg_catalog.jsonb_array_elements(event_row.event -> 'teachers') with ordinality role(value, ordinality)
    where event_row.run_id = p_run_id
  ), identities as materialized (
    select distinct_role.identity, distinct_role.identity ->> 0 as source_id,
      internal.jiaowubao_payroll_name_keys(distinct_role.identity ->> 1) as name_keys
    from (select distinct role.identity from roles role) distinct_role
  ), matches as materialized (
    select identity_row.identity,
      coalesce((select pg_catalog.array_agg(distinct profile.teacher_id)
        from roster profile where identity_row.source_id = any(profile.source_ids)), array[]::text[]) as source_ids,
      coalesce((select pg_catalog.array_agg(distinct profile.teacher_id)
        from roster profile where profile.name_keys && identity_row.name_keys), array[]::text[]) as name_ids
    from identities identity_row
  ), candidates as (
    select role.*, matched.source_ids, matched.name_ids
    from roles role
    join matches matched on matched.identity = role.identity
  ), resolved as (
    select candidate.*,
      case when pg_catalog.cardinality(candidate.source_ids) > 1
          or pg_catalog.cardinality(candidate.name_ids) > 1
          or (pg_catalog.cardinality(candidate.source_ids) = 1
            and pg_catalog.cardinality(candidate.name_ids) = 1
            and candidate.source_ids[1] is distinct from candidate.name_ids[1])
        then null else coalesce(candidate.source_ids[1], candidate.name_ids[1]) end as resolved_id,
      array(select distinct teacher_id from pg_catalog.unnest(candidate.source_ids || candidate.name_ids) teacher_id) as candidate_ids
    from candidates candidate
  ), by_teacher as (
    select candidate_id,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'calendarId', role.calendar_id, 'event', role.event,
        'teacher', role.teacher, 'resolvedId', role.resolved_id
      ) order by role.calendar_id, role.role_index) as role_entries
    from resolved role
    cross join lateral pg_catalog.unnest(role.candidate_ids) candidate_id
    group by candidate_id
  )
  select pg_catalog.jsonb_build_object(
    'runId', p_run_id::text, 'revision', p_revision,
    'byTeacher', coalesce((select pg_catalog.jsonb_object_agg(candidate_id, role_entries)
      from by_teacher), '{}'::jsonb)
  )
$$;
