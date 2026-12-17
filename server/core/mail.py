import smtplib
import ssl
from email.message import EmailMessage

from core.config import settings


def deliver(message: EmailMessage) -> None:
    with smtplib.SMTP(
        settings.SMTP_HOST, settings.SMTP_PORT, timeout=10
    ) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if settings.SMTP_USERNAME:
            smtp.login(
                settings.SMTP_USERNAME,
                settings.SMTP_PASSWORD.get_secret_value()
                if settings.SMTP_PASSWORD
                else "",
            )
        smtp.send_message(message)
