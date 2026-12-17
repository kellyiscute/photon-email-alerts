# Email Alerts for Photon

Get a text when an important email arrives, and nothing for the rest.

Forward your inbox to your Photon project's email address. A language model reads each new message, and when it's worth your attention now, you get a short text on iMessage, WhatsApp, Telegram or SMS:

```
Important email from dana@example.com
Subject: Contract needs your signature

Dana sent the final contract and asks you to sign it by Friday, Dec 19.

Why I flagged it: deadline this week
```

It never replies to email and never writes to anyone but you.

The assistant is called **Email Alerts**. Its chat replies are fixed text, not written by the model, so asked who it is or which model it uses, it gives its name and never names a model or model vendor.

## What counts as important

By default: a person writing to you and expecting an answer, deadlines in the next few days, money owed, security alerts and sign-in codes, travel changes, interviews, and legal or medical mail. Newsletters, promotions, social notifications and routine receipts stay quiet.

Write your own rules in `ALERT_RULES`, such as "anything from my manager, never GitHub notifications". They win over the defaults.

If the model can't be reached, the email is passed on anyway with a note, so nothing important is missed.

## Setup

1. Connect **Email** to your Photon project, plus one chat channel: iMessage, WhatsApp, Telegram or SMS.
2. Deploy the template and set `OPENROUTER_API_KEY`. On a dedicated line, also set `OWNER_HANDLES` to your phone number (or Telegram username).
3. **Text the assistant once** on your chat channel, anything at all. It introduces itself ("Hi! I'm Email Alerts, an assistant here on Photon…"), answers "Got it", and from then on sends alerts to that chat. Photon lines can't start a chat with you, so this first text is needed.
4. Forward your mail to the project's email address. In Gmail: Settings, then Forwarding and POP/IMAP, then Add a forwarding address. Gmail first sends a confirmation code to that address, and you get it as an alert.

Only `OWNER_HANDLES` and the phones paired on a shared line can pair a chat. Anyone else who texts the line is ignored.

## Limits

- 120 emails checked and 20 alerts sent per hour (`MAX_CHECKS_PER_HOUR`, `MAX_ALERTS_PER_HOUR`), so a flood of mail can't flood your phone or your model bill.
- Mail marked as spam, out-of-office replies and bounces are skipped without a model call.
- Attachments aren't read. The model sees their names only.

## How it works

```
your inbox ──forward──► Photon email ──signed webhook──► /api/photon/webhook
                                                              │ OpenRouter: important?
you ◄──text── Photon iMessage/WhatsApp/Telegram/SMS ◄─────────┘ yes
```

- `src/assistant.js`: judges each email and sends the alert; pairs your chat when you text it.
- `src/state.js`: remembers the paired chat in `STATE_DIR/state.json` (the Railway volume at `/data`).
- `src/webhook.js`: checks Photon's Standard Webhooks signature on the raw body.
- `src/server.js`: the HTTP endpoint. It answers Photon with `204` at once and does the work afterwards.

Each alert uses `alert-<message id>` as its idempotency key, so a retried delivery never texts you twice.

## Variables

| Name | What it's for |
| --- | --- |
| `OPENROUTER_API_KEY` | Calls the language model through [OpenRouter](https://openrouter.ai/keys). |
| `OWNER_HANDLES` | Phone numbers or Telegram usernames allowed to pair a chat. Needed on a dedicated line. |
| `ALERT_RULES` | Optional: what counts as important for you. |
| `OPENROUTER_MODEL` | Optional OpenRouter model ID. |

Photon fills in `PHOTON_PROJECT_ID`, `PHOTON_API_KEY`, `PHOTON_API_URL`, `PHOTON_WEBHOOK_SECRET` and `OWNER_PHONES`.

## Run it yourself

You need Node.js 22 or newer, a Photon project with Email and one chat channel connected, and a public HTTPS URL for the webhook (for example from a tunnel).

1. Install from the lockfile:

   ```sh
   npm ci
   ```

2. Copy `.env.example` to `.env` and fill it in. `PHOTON_WEBHOOK_SECRET` is the `whsec_...` signing secret of your project's webhook destination. The paired chat is saved in `./data`.
3. Start the server. It listens on `PORT` (default `3000`) at `/api/photon/webhook`.

   ```sh
   node --env-file=.env src/server.js
   ```

4. In your Photon project, add a webhook destination for `<your public URL>/api/photon/webhook` with the `message.received` event. Then text the assistant once and forward yourself a test email.

Run the tests with `npm test`.

## License

MIT
