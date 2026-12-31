package bank.api;

import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

/** E-mail Component: the last e-mails that do not go through the Notification Service yet. */
@Component
public class EmailComponent {
  private final JavaMailSender mail;

  public EmailComponent(JavaMailSender mail) {
    this.mail = mail;
  }

  public void sendResetLink(String to, String code) {
    SimpleMailMessage message = new SimpleMailMessage();
    message.setTo(to);
    message.setSubject("Reset your password");
    message.setText("Open https://bigbank.example/reset/" + code + " within 15 minutes. The link works once.");
    mail.send(message);
  }
}
