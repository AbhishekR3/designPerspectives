package bank.api;

import bank.api.UserStore;
import java.util.List;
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
    boolean locked = user != null && user.locked();
    boolean ok = user != null && !locked && passwords.matches(password, user.passwordHash());
    if (user != null && !locked) users.countAttempt(user.id(), ok);
    users.logAccess(username, ok ? "ok" : locked ? "locked" : "refused");
    return ok ? sessions.start(user.id()) : null;
  }

  public String customerOf(String session) {
    return sessions.customer(session);
  }

  public List<String> accountsOf(String session) {
    return users.accounts(customerOf(session));
  }

  public void requireOwner(String session, String accountId) {
    if (!users.owns(customerOf(session), accountId)) throw new SecurityException("Not your account.");
  }

  public void endSession(String session) {
    sessions.end(session);
  }

  /** A code that works once, and the address the bank has for this customer; null when there is no such customer. */
  public Reset startReset(String username) {
    UserStore.User user = users.find(username);
    return user == null ? null : new Reset(user.email(), sessions.startReset(username, UUID.randomUUID().toString()));
  }

  public void changePassword(String code, String password) {
    users.setPassword(sessions.useReset(code), passwords.encode(password));
  }

  public record Reset(String email, String code) {}

  /** What the Session Cache does for this service. */
  public interface SessionCache {
    String start(String customerId);
    String customer(String session);
    void end(String session);
    String startReset(String username, String code);
    String useReset(String code);
  }
}
