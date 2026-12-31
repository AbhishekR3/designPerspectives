package bank.web;

import jakarta.servlet.*;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.stereotype.Component;

/** Security Headers Filter: tells the browser to run the bank's own scripts only, and to show the site in no other page. */
@Component
public class SecurityHeadersFilter implements Filter {
  @Override
  public void doFilter(ServletRequest request, ServletResponse response, FilterChain next) throws IOException, ServletException {
    HttpServletResponse http = (HttpServletResponse) response;
    http.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'");
    http.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    http.setHeader("Referrer-Policy", "no-referrer");
    next.doFilter(request, response);
  }
}
