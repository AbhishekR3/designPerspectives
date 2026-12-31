package bank.api;

import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** The customers, their sign-in details and the access log in the Oracle schema. */
@Repository
public class UserStore {
  private final JdbcTemplate db;

  public UserStore(JdbcTemplate db) {
    this.db = db;
  }

  public User find(String username) {
    return db.query(
            "select u.user_id, u.email, l.password_hash, case when l.locked_until > systimestamp then 1 else 0 end"
                + " from users u join logins l on l.user_id = u.user_id where u.username = ?",
            (row, n) -> new User(row.getString(1), row.getString(2), row.getString(3), row.getBoolean(4)),
            username)
        .stream().findFirst().orElse(null);
  }

  /** The accounts that this customer may see. */
  public List<String> accounts(String userId) {
    return db.queryForList("select account_id from user_accounts where user_id = ?", String.class, userId);
  }

  public boolean owns(String userId, String accountId) {
    return db.queryForObject("select count(*) from user_accounts where user_id = ? and account_id = ?", Integer.class, userId, accountId) > 0;
  }

  public void setPassword(String username, String hash) {
    db.update("update logins set password_hash = ? where user_id = (select user_id from users where username = ?)", hash, username);
  }

  /** Five wrong passwords in a row lock the sign-in for 15 minutes; a right one starts the count again. */
  public void countAttempt(String userId, boolean ok) {
    if (ok) db.update("update logins set failed_count = 0, last_login = systimestamp where user_id = ?", userId);
    else
      db.update(
          "update logins set failed_count = mod(failed_count + 1, 5),"
              + " locked_until = case when failed_count = 4 then systimestamp + interval '15' minute else locked_until end where user_id = ?",
          userId);
  }

  public void logAccess(String username, String outcome) {
    db.update("insert into access_log (username, outcome, at) values (?, ?, systimestamp)", username, outcome);
  }

  public record User(String id, String email, String passwordHash, boolean locked) {}
}
