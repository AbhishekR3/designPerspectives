-- Decisions Table: what the analysts decided. The model learns from it once a month.
create table decisions (
  id          bigint       generated always as identity primary key,
  case_id     uuid         not null references cases (case_id),
  released    boolean      not null,
  reason      text         not null,
  analyst     text         not null,
  decided_at  timestamptz  not null default now()
);
revoke update, delete on decisions from public;
