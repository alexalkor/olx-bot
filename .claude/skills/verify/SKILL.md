---
name: verify
description: Use after changing the OLX bot, to prove it works before and after the deploy.
---

# Verify a change as a user

Run `sh scripts/check.sh` first. Then:

1. Telegram and OLX can't be relied on from a cloud session, so the offline tests in `tests/` are the local proof. A new behaviour gets a test that goes from the incoming update to the reply.
2. A merge to `main` deploys the live Worker. Afterwards open its `/health`: new version, a recent cron run, no `lastUiError`.
3. Ask Alex to send `/start` and run one search in @olxsmartbot when a screen changed.
4. Show the test result and the `/health` output.
