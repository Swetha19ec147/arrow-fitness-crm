# Security notes

Checked on 10 Dec 2026 against the OWASP Top 10 (web) and the OWASP API Security Top 10. There is no mobile app in this
project, so the OWASP Mobile list does not apply; the website works on a phone browser and follows the web list.

## What is in place

| Area | How it is handled |
|---|---|
| Broken access control | Every route is closed to trainers and members unless it lists their role. A trainer sees only assigned members and a member only their own rows, enforced again by the database (row-level security), not just the API. |
| Passwords and sessions | scrypt with a salt per password; at least 10 characters with a number; five wrong tries lock an email for 15 minutes; a password change or reset ends every other session at once. |
| Injection | Every value reaches SQL as a parameter. All input is checked with zod. CSV exports neutralise cells that start with `=`, `+`, `-` or `@`. |
| Cross-site scripting | Strict Content Security Policy with a new nonce per page, no inline scripts, no `dangerouslySetInnerHTML`. |
| Other browser protections | HSTS, no framing, no sniffing, a locked-down permissions policy, CORS limited to the gym's own web address. |
| Fingerprint device | A per-device secret, stored only as a hash and compared in constant time. |
| Errors and logs | Unexpected errors return a plain message. The access log keeps no request bodies. The public health page shows only yes or no. |
| Rate limits | 300 requests a minute by default, 20 a minute on login, 10 on password change. |

## Known and accepted

- **Locking by email.** Anyone can lock a known email for 15 minutes by guessing wrong. That is the price of stopping guessing from many addresses. If it happens to the owner, wait 15 minutes.
- **Sign-in token in browser storage.** Standard for this kind of site; the Content Security Policy is what protects it.
- **`zod` and `postcss` reports in `npm audit`.** The fixes are major-version upgrades. Zod's report needs very large inputs, and requests are capped at 1 MB. PostCSS's report needs an attacker to control the CSS, which here is only the gym's own file.
- **`@nestjs/core` and `file-type` reports.** They concern server-sent events and file uploads, which this app does not use.

## Before going live

1. Keep the GitHub repository **private**. The test and demo files contain demo-only passwords.
2. Set `TRUST_PROXY` (usually `1`) when the API is behind Render or Cloud Run, or all visitors share one rate limit.
3. Use real random values for `JWT_SECRET` and the database passwords. The ones in `infra/docker-compose.dev.yml` are for a development machine only.
4. Run `npm audit` again before each release.
