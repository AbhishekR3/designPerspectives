package bank.api;

import java.math.BigDecimal;
import java.util.List;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** Mainframe Banking System Facade: the one place that knows the mainframe's XML. */
@Component
public class MainframeFacade {
  private final RestClient mainframe;

  public MainframeFacade(RestClient.Builder http) {
    this.mainframe = http.baseUrl(System.getenv("MAINFRAME_URL")).build();
  }

  /** The balance of each account, one call after another. No circuit breaker yet: a slow mainframe makes the page slow. */
  public List<Balance> balances(List<String> accountIds) {
    return accountIds.stream().map(this::balance).toList();
  }

  private Balance balance(String accountId) {
    return mainframe.get().uri("/accounts/{id}/balance", accountId).accept(MediaType.APPLICATION_XML).retrieve().body(Balance.class);
  }

  public record Balance(String accountId, String name, BigDecimal available) {}
}
