# Setup Guide

Three external accounts to configure: Azure (Microsoft Graph), Anthropic, and SMTP.
Total time: ~20 minutes, mostly waiting for Azure to save.

---

## 1. Azure App Registration (Microsoft Graph)

This gives the app permission to read your Outlook calendars.

### Steps

1. Go to [portal.azure.com](https://portal.azure.com) and sign in with the Microsoft
   account whose calendars you want to read.

2. Search for **"App registrations"** in the top bar and open it.

3. Click **"New registration"**.
   - Name: `daily-briefing` (or anything you like)
   - Supported account types:
     - Personal account (outlook.com, hotmail.com): choose **"Personal Microsoft accounts only"**
     - Work/school account: choose **"Accounts in this organizational directory only"**
   - Redirect URI: leave blank
   - Click **Register**

4. On the app's overview page, copy:
   - **Application (client) ID** → this is your `AZURE_CLIENT_ID`
   - **Directory (tenant) ID** → use this as `AZURE_TENANT_ID` for work accounts.
     For personal accounts, use `common`.

5. In the left sidebar, click **"Authentication"**.
   - Under "Advanced settings", set **"Allow public client flows"** to **Yes**.
   - Click **Save**.
   - This enables the device code flow used by `bun run auth`.

6. In the left sidebar, click **"API permissions"**.
   - Click **"Add a permission"** → **"Microsoft Graph"** → **"Delegated permissions"**
   - Search for and add:
     - `Calendars.Read`
     - `User.Read`
   - Click **"Add permissions"**

7. If this is a **work account**, you may see a yellow warning:
   "Admin consent required." Ask your IT admin to grant consent, or check if
   your tenant allows users to consent to these scopes themselves
   (tenant setting: "User consent for apps").

   Personal accounts do not need admin consent.

### Verify

After saving, your API permissions list should show:
```
Microsoft Graph
  Calendars.Read    Delegated    ✓ Granted
  User.Read         Delegated    ✓ Granted
```

---

## 2. Anthropic API Key

1. Go to [console.anthropic.com](https://console.anthropic.com)
2. Create an API key
3. Copy it into `ANTHROPIC_API_KEY` in your `.env`

The briefing uses `claude-sonnet-4-6`. A typical day (5 meetings) costs roughly
$0.01–0.03 in API credits.

---

## 3. Gmail SMTP (or any SMTP provider)

### Gmail with App Password (recommended)

Gmail requires an App Password if you have 2-factor authentication enabled
(which you should).

1. Go to [myaccount.google.com/security](https://myaccount.google.com/security)
2. Under "How you sign in to Google", click **"2-Step Verification"**
3. Scroll to the bottom and click **"App passwords"**
4. Create a new app password — name it `daily-briefing`
5. Copy the 16-character password into `SMTP_PASS`

`.env` settings for Gmail:
```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASS=xxxx xxxx xxxx xxxx
EMAIL_TO=you@gmail.com
```

### Other providers

| Provider | SMTP_HOST | SMTP_PORT |
|---|---|---|
| Outlook/Hotmail | smtp-mail.outlook.com | 587 |
| iCloud | smtp.mail.me.com | 587 |
| Fastmail | smtp.fastmail.com | 587 |
| SendGrid | smtp.sendgrid.net | 587 |

---

## 4. Google Maps API Key (optional)

Enables address geocoding and location trust scoring. Without it, locations
are shown as-is with `[UNVERIFIED]`.

1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Create a project (or use an existing one)
3. Enable the **Geocoding API**
4. Create an API key under "Credentials"
5. Restrict the key to "Geocoding API" only
6. Copy it into `GOOGLE_MAPS_API_KEY`

Free tier: 40,000 geocoding requests/month. A typical day uses ~5–20 requests.

---

## 5. Configure and Run

```bash
# Copy the example and fill in your values
cp .env.example .env
# Edit .env with your keys

# Authenticate with Microsoft (one-time, opens a browser)
bun run auth
# Follow the prompt: visit the URL, enter the code, sign in.
# You'll see: "Authenticated as: Your Name"

# Start the service
bun run start
```

The app will:
- Start the web server at [localhost:3000](http://localhost:3000)
- Log the scheduled run time
- Run the briefing pipeline daily at your configured time
- Send the briefing to `EMAIL_TO`

### On-demand refresh

Visit [localhost:3000](http://localhost:3000) and click **Refresh**, or:

```bash
curl -X POST http://localhost:3000/refresh
```

---

## 6. Run on startup (optional)

### Windows — Task Scheduler

1. Open Task Scheduler
2. Create a new task:
   - Trigger: "At startup"
   - Action: `bun run start`
   - Working directory: path to `daily-briefing/`
3. Check "Run whether user is logged on or not"

### macOS — launchd

Create `~/Library/LaunchAgents/com.daily-briefing.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.daily-briefing</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/bun</string>
    <string>run</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/path/to/daily-briefing</string>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/daily-briefing.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/daily-briefing-error.log</string>
</dict>
</plist>
```

Load it:
```bash
launchctl load ~/Library/LaunchAgents/com.daily-briefing.plist
```

---

## Troubleshooting

**`bun run auth` says "AADSTS50020: User account not found"**
Your `AZURE_TENANT_ID` is set to a work tenant but you're signing in with a
personal account (or vice versa). Set `AZURE_TENANT_ID=common` for personal accounts.

**`bun run auth` completes but no calendars appear**
The app may only have access to your primary calendar. Verify `Calendars.Read`
is granted in the Azure portal and that you consented during the device flow.

**Email not arriving**
Check your spam folder. For Gmail, verify the App Password is correct —
it's 16 characters with no spaces. If `SMTP_PORT=465`, the app will use
TLS; `587` uses STARTTLS.

**"Briefing auth expired" email**
Run `bun run auth` again. Microsoft access tokens last ~1 hour; MSAL
automatically refreshes them using the refresh token (which lasts ~90 days).
If the process was restarted or the token file deleted, re-auth is required.
