-- User tables: one row per customer who uses internet banking, and the accounts each may see.
create table users (
  user_id     number        primary key,
  username    varchar2(64)  not null unique,
  email       varchar2(254) not null,
  created_at  timestamp     default systimestamp not null
);

create table user_accounts (
  user_id     number        not null references users (user_id),
  account_id  varchar2(20)  not null, -- the mainframe's account number; balances are never copied here
  primary key (user_id, account_id)
);
