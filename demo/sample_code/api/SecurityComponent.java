package bank.api;

import bank.api.UserStore;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/** Security Component: signing in, sessions and password changes. */
@Component
public class SecurityComponent {
  private final UserStore users;
  private final SessionCache sessions;
  private final PasswordEncoder passwords;

  public SecurityComponent(UserStore users, SessionCache sessions, PasswordEncoder passwords) {
    this.users = users;
    this.sessions = sessions;
    this.passwords = passwords;
  }

  /** The new session's ID, or null when the customer or the password is wrong. Both are written to the access log. */
  public String authenticate(String username, String password) {
    UserStore.User user = users.find(username);
    boolean ok = user != null && passwords.matches(password, user.passwordHash());
    users.logAccess(username, ok);
    return ok ? sessions.start(user.id()) : null;
  }

  public String customerOf(String session) {
    return sessions.customer(session);
  }

  public void requireOwner(String session, String accountId) {
    if (!users.owns(customerOf(session), accountId)) throw new SecurityException("Not your account.");
  }

  public void endSession(String session) {
    sessions.end(session);
  }

  public String startReset(String username) {
    return users.find(username) == null ? null : sessions.startReset(username, UUID.randomUUID().toString());
  }

  public void changePassword(String code, String password) {
    users.setPassword(sessions.useReset(code), passwords.encode(password));
  }

  /** What the Session Cache does for this service. */
  public interface SessionCache {
    String start(String customerId);
    String customer(String session);
    void end(String session);
    String startReset(String username, String code);
    String useReset(String code);
  }
}
