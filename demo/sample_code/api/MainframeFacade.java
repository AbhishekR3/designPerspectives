package bank.api;

import java.math.BigDecimal;
import java.util.List;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** Mainframe Banking System Facade: the one place that knows the mainframe's XML. */
@Component
public class MainframeFacade {
  private final RestClient mainframe;

  public MainframeFacade(RestClient.Builder http) {
    this.mainframe = http.baseUrl(System.getenv("MAINFRAME_URL")).build();
  }

  /** The balance of each account of a customer. No circuit breaker yet: a slow mainframe makes this call slow. */
  public List<Balance> balances(String customerId) {
    BalanceList reply = mainframe.post().uri("/enquiries").body("<BalanceEnquiry customer=\"" + customerId + "\"/>").retrieve().body(BalanceList.class);
    return reply == null ? List.of() : reply.accounts();
  }

  public record Balance(String accountId, String name, BigDecimal available) {}

  public record BalanceList(List<Balance> accounts) {}
}
