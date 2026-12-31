package bank.api;

import bank.api.EmailComponent;
import bank.api.SecurityComponent;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Reset Password Controller: a link that works once, sent to the address the bank already has. */
@RestController
@RequestMapping("/api/password-resets")
public class ResetPasswordController {
  private final SecurityComponent security;
  private final EmailComponent email;

  public ResetPasswordController(SecurityComponent security, EmailComponent email) {
    this.security = security;
    this.email = email;
  }

  /** Answers the same whether the customer exists or not, so nobody can find out who banks here. */
  @PostMapping
  @ResponseStatus(HttpStatus.ACCEPTED)
  public void requestReset(@RequestBody ResetRequest request) {
    SecurityComponent.Reset reset = security.startReset(request.username());
    if (reset != null) email.sendResetLink(reset.email(), reset.code());
  }

  @PutMapping("/{code}")
  public void applyReset(@PathVariable String code, @RequestBody NewPassword body) {
    security.changePassword(code, body.password());
  }

  public record ResetRequest(String username) {}

  public record NewPassword(String password) {}
}
