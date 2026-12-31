-- Cases Table: one row per held payment.
create table cases (
  case_id    uuid         primary key default gen_random_uuid(),
  account    text         not null,
  payee      text         not null,
  score      numeric(3,2) not null,
  state      text         not null default 'open' check (state in ('open', 'released', 'blocked')),
  opened_at  timestamptz  not null default now()
);
create index open_cases on cases (opened_at) where state = 'open';
