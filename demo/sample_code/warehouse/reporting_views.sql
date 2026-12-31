-- Reporting Views: what the reports read. They hold counts of at least ten people, so no view shows what one person did.
create or replace view analytics.daily_active_customers as
select event_ts::date as day, count(distinct user_ref) as customers
  from analytics.usage_events
 group by day
having count(distinct user_ref) >= 10;

create or replace view analytics.feature_use as
select event_type, date_trunc('week', event_ts) as week, count(*) as events
  from analytics.usage_events
 group by event_type, week
having count(distinct user_ref) >= 10;
