"""Build the verification email independently of its delivery channel."""

from datetime import UTC, datetime
from email.message import EmailMessage
from html import escape

from core.config import settings


def verification_email(address: str, link: str, minutes: int) -> EmailMessage:
    message = EmailMessage()
    message["From"] = (
        settings.SMTP_FROM or "AD. Sentry <no-reply@example.invalid>"
    )
    message["To"] = address
    message["Subject"] = "Verify Email Address"
    intro = "Please click the button below to verify your email address."
    expiry = f"The link expires in {minutes} minutes."
    notice = "If you did not expect this request, you can ignore this email."
    message.set_content(
        "Hello!\n\n"
        f"Please open this link to verify your email address. {expiry}\n\n"
        f"{link}\n\n{notice}\n\nRegards,\nAD. Sentry"
    )
    url = escape(link)
    message.add_alternative(
        f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verify Email Address</title>
</head>
<body style="margin:0;background:#edf2f7;color:#718096;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td align="center" style="padding:25px 12px;color:#3d4852;font-size:19px;font-weight:bold">AD. Sentry</td></tr>
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"
 style="max-width:570px;background:#ffffff;border:1px solid #e8e5ef;border-radius:2px;table-layout:fixed">
<tr><td style="padding:32px;font-size:16px;line-height:1.5">
<h1 style="margin:0 0 16px;color:#3d4852;font-size:18px">Hello!</h1>
<p style="margin:0">{intro}</p>
<div style="text-align:center;margin:30px auto">
<a href="{url}" style="display:inline-block;background:#2d3748;color:#ffffff;border:solid #2d3748;border-width:8px 18px;border-radius:4px;text-decoration:none">Verify Email Address</a>
</div>
<p>{expiry} {notice}</p>
<p>Regards,<br>AD. Sentry</p>
<div style="margin-top:25px;padding-top:25px;border-top:1px solid #e8e5ef;font-size:14px">
If the “Verify Email Address” button does not work, copy this URL into your browser.<br>
<a href="{url}" style="color:#3869d4;word-break:break-all;overflow-wrap:anywhere">{url}</a>
</div>
</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:32px;color:#b0adc5;font-size:12px">
© {datetime.now(UTC).year} AD. Sentry. All rights reserved.
</td></tr>
</table>
</body>
</html>""",
        subtype="html",
    )
    return message
