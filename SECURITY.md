# Security

- No secrets are stored in this repository. The owner's keys live only in Render environment variables.
- Only the owner's Telegram chat can control the bot. Anyone else can only ask for access; nothing works for them until the owner approves. Approved users can only see and control their own account.
- Users' exchange keys are entered through a one-time private link and stored encrypted (AES-256-GCM).
- Telegram webhook calls are verified with a secret header; the public URL reveals nothing.
- The bot cannot change its own code. Changes are made in this repository, tested, then deployed.
- If a key is ever exposed: revoke it at its source (Kalshi, Polymarket, Telegram @BotFather `/revoke`) and replace it in Render.
