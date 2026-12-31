package bank.api;

import bank.api.SecurityComponent;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Sign In Controller: starts and ends a customer's session. */
@RestController
public class SignInController {
  private final SecurityComponent security;

  public SignInController(SecurityComponent security) {
    this.security = security;
  }

  @PostMapping("/api/session")
  public ResponseEntity<SignInReply> signIn(@RequestBody SignInRequest request) {
    String session = security.authenticate(request.username(), request.password());
    if (session == null) return ResponseEntity.status(401).body(new SignInReply(false, null));
    return ResponseEntity.ok(new SignInReply(true, session));
  }

  @DeleteMapping("/api/session")
  public void signOut(@RequestHeader("Authorization") String session) {
    security.endSession(session);
  }

  public record SignInRequest(String username, String password) {}

  public record SignInReply(boolean ok, String session) {}
}
