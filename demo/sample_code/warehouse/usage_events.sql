-- Usage Events Table: every event once, however often a night was loaded.
merge into analytics.usage_events as t
using analytics.staging_usage_events as s
   on t.event_id = s.event_id
 when not matched then
      insert (event_id, event_type, event_ts, user_ref, payload)
      values (s.event_id, s.event_type, s.event_ts, s.user_ref, s.payload);
