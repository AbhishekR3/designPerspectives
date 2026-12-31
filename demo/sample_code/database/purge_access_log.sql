-- Purge job: drops the months of the access log that are older than 13 months. Runs on the 2nd of each month.
create or replace procedure purge_access_log as
begin
  for p in (
    select partition_name
      from user_tab_partitions
     where table_name = 'ACCESS_LOG'
       and partition_position > 1
       and partition_position <= (select max(partition_position) - 13 from user_tab_partitions where table_name = 'ACCESS_LOG')
  ) loop
    execute immediate 'alter table access_log drop partition ' || p.partition_name;
  end loop;
end;
/
