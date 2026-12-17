"""Build the verification email independently of its delivery channel."""

from email.message import EmailMessage
from html import escape

from core.config import settings


def verification_email(address: str, link: str, minutes: int) -> EmailMessage:
    message = EmailMessage()
    message["From"] = (
        settings.SMTP_FROM or "AD. Sentry <no-reply@example.invalid>"
    )
    message["To"] = address
    message["Subject"] = "Verify your AD. Sentry email address"
    message.set_content(
        "Verify your email address\n\n"
        "Open the link below and select Verify email to confirm this address "
        "for your AD. Sentry workspace.\n\n"
        f"{link}\n\n"
        f"This link expires in {minutes} minutes. If it expires, sign in to "
        "request a new one.\n\n"
        "If you did not expect this request, you can ignore this email."
    )
    url = escape(link)
    message.add_alternative(
        f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify your AD. Sentry email address</title>
</head>
<body style="margin:0;background:#f8fafc;color:#0f172a;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"
 style="max-width:540px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;table-layout:fixed">
<tr><td style="padding:20px 28px;border-bottom:1px solid #e2e8f0;font-size:18px;font-weight:bold">
<span style="color:#0369a1">AD.</span> Sentry
</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.55">
<h1 style="margin:0 0 12px;font-size:24px;line-height:1.25">Verify your email address</h1>
<p style="margin:0 0 20px">Confirm this address to access your AD. Sentry workspace.
Open the link below, then select <strong>Verify email</strong>.</p>
<a href="{url}" style="display:inline-block;background:#0369a1;color:#ffffff;border:12px solid #0369a1;border-radius:6px;font-weight:bold;text-decoration:none">Verify email address</a>
<p style="margin:20px 0">This link expires in <strong>{minutes} minutes</strong>.
If it expires, sign in to request a new one.</p>
<p style="margin:0 0 6px;font-size:13px;color:#475569">If the button does not work, copy this link into your browser.</p>
<a href="{url}" style="font-size:13px;color:#0369a1;word-break:break-all;overflow-wrap:anywhere">{url}</a>
</td></tr>
<tr><td style="padding:18px 28px;border-top:1px solid #e2e8f0;font-size:13px;color:#475569">
If you did not expect this request, you can ignore this email.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>""",
        subtype="html",
    )
    return message
