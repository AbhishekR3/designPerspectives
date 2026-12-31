package bank.api;

import bank.api.MainframeFacade;
import bank.api.SecurityComponent;
import java.util.List;
import org.springframework.web.bind.annotation.*;

/** Accounts Summary Controller: the accounts page's data, and the links to past statements. */
@RestController
@RequestMapping("/api/accounts")
public class AccountsSummaryController {
  private final MainframeFacade mainframe;
  private final SecurityComponent security;
  private final StatementLinks statements;

  public AccountsSummaryController(MainframeFacade mainframe, SecurityComponent security, StatementLinks statements) {
    this.mainframe = mainframe;
    this.security = security;
    this.statements = statements;
  }

  @GetMapping
  public List<MainframeFacade.Balance> summary(@RequestHeader("Authorization") String session) {
    return mainframe.balances(security.accountsOf(session));
  }

  @GetMapping("/{id}/statements")
  public List<String> statements(@PathVariable String id, @RequestHeader("Authorization") String session) {
    security.requireOwner(session, id);
    return statements.linksFor(id);
  }

  /** Signed download links, made by the Statement Store. */
  public interface StatementLinks {
    List<String> linksFor(String accountId);
  }
}
