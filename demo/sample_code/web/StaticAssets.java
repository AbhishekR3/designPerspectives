package bank.web;

import java.time.Duration;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Static Files: the page's scripts and styles, with the version in the name so browsers can keep them for a year. */
@Component
public class StaticAssets implements WebMvcConfigurer {
  private final Map<String, String> versions = Map.of("app.js", "app.7f3a.js", "app.css", "app.19cc.css");

  public String addressOf(String name) {
    return "/assets/" + versions.getOrDefault(name, name);
  }

  @Override
  public void addResourceHandlers(ResourceHandlerRegistry registry) {
    registry.addResourceHandler("/assets/**").addResourceLocations("classpath:/assets/").setCacheControl(CacheControl.maxAge(Duration.ofDays(365)));
  }
}
