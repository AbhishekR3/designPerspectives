package bank.api;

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
            "select u.user_id, l.password_hash from users u join logins l on l.user_id = u.user_id where u.username = ?",
            (row, n) -> new User(row.getString(1), row.getString(2)),
            username)
        .stream().findFirst().orElse(null);
  }

  public boolean owns(String userId, String accountId) {
    return db.queryForObject("select count(*) from user_accounts where user_id = ? and account_id = ?", Integer.class, userId, accountId) > 0;
  }

  public void setPassword(String username, String hash) {
    db.update("update logins set password_hash = ? where user_id = (select user_id from users where username = ?)", hash, username);
  }

  public void logAccess(String username, boolean ok) {
    db.update("insert into access_log (username, outcome, at) values (?, ?, systimestamp)", username, ok ? "ok" : "refused");
  }

  public record User(String id, String passwordHash) {}
}
