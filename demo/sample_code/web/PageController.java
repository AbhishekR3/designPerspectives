package bank.web;

import bank.web.StaticAssets;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;

/** Page Controller: every address of the web app gets the same page; the page itself decides what to show. */
@Controller
public class PageController {
  private final StaticAssets assets;

  public PageController(StaticAssets assets) {
    this.assets = assets;
  }

  @GetMapping({"/ib", "/ib/**"})
  public String page(Model model) {
    model.addAttribute("script", assets.addressOf("app.js"));
    model.addAttribute("style", assets.addressOf("app.css"));
    return "index";
  }
}
