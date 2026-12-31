-- Access log: who tried to sign in, when, and whether it worked. Rows are only ever added.
create table access_log (
  id        number        generated always as identity primary key,
  username  varchar2(64)  not null,
  outcome   varchar2(10)  not null check (outcome in ('ok', 'refused', 'locked')),
  at        timestamp     not null
)
partition by range (at) interval (numtoyminterval(1, 'MONTH'))
(partition first_month values less than (timestamp '2025-01-01 00:00:00'));
