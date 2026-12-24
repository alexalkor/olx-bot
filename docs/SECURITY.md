# Security

Data: chat ids and saved searches in Workers KV. Public repo, so no secrets or personal data here.
Attackers: forged webhook calls, strangers calling admin paths. Protect: signed webhook, `X-Secret` on admin paths, one chat never sees another.

## Accepted risks
None recorded yet. Only the owner adds one here, with the date.
