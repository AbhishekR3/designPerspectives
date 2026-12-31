-- Sign-in tables: kept apart from the users, so that few people and programs can read them.
create table logins (
  user_id        number         primary key references users (user_id),
  password_hash  varchar2(128)  not null, -- salted; the password itself is never stored
  passcode_seed  varchar2(128),
  failed_count   number(3)      default 0 not null,
  locked_until   timestamp,
  last_login     timestamp
);
