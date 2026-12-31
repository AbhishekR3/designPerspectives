-- Staging Table: last night's masked events as they came, emptied before each load.
create or replace transient table analytics.staging_usage_events (
  event_id    varchar  not null,
  event_type  varchar  not null,
  event_ts    timestamp_ntz not null,
  user_ref    varchar,          -- a made-up reference; the customer's ID stays outside
  payload     variant,
  loaded_at   timestamp_ntz default current_timestamp()
);
