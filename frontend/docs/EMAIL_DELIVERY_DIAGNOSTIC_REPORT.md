# Email Verification Delivery: Diagnostic Report

Date: 2026-12-11 · Branch `Frontend-elsuraj` · HEAD `6eafbcd` (equal to `origin/main`) · Read-only investigation

Nothing was changed during this investigation:
- no source code;
- no environment variables;
- no hosted requests;
- no emails sent;
- no tokens created.

The only new file is this report.

## 1. Summary

**The warning comes from the browser's own 30-second limit.** It is not a proxy or gateway error. The resend request uses the client's `auth` timeout, which is exactly 30 s (30,000 ms). When that limit passes, the client aborts the request. Because the request is a write, the client reports it as having an unknown outcome. The owner's "Initial connection 30.00 s" timing matches this exactly. The proxy limit (55 s) and the Vercel function limit (60 s) were never reached.

**The backend sends the email synchronously and never tells the caller when sending fails.** The resend endpoint waits for the email to be sent before it answers. It then returns `202 "Verification email sent"` whatever happens.

**The SMTP transport has no timeouts of its own, so it uses nodemailer's defaults.** That means up to 2 minutes just to connect. Render's free web services cannot send outbound traffic on ports 25, 465 or 587. If the hosted backend sends mail by SMTP on the free plan, the request would hang well past 30 s and the email would never arrive. That matches both symptoms.

**This is the leading hypothesis, but it is not confirmed.** Confirming it needs:
- the Render logs;
- whether the mail variables are set on Render (names only);
- the Render plan;
- the Resend dashboard.

I do not have access to any of these.

**Where the fault lies:**
- **Backend and hosting configuration:** the root cause. This is owned by the backend team and DevOps.
- **Frontend:** behaves as designed. It reports an unconfirmed write honestly and does not retry it.

## 2. Request flow

| # | Stage | Where | What happens (confirmed from source) |
|---|---|---|---|
| 1 | Button | `web/src/components/auth/email-verification.tsx` `ResendVerificationButton` | Allows one request at a time, with a 60 s cooldown after success. A 429 uses `Retry-After`. Nothing is retried automatically. |
| 2 | Hook | `web/src/lib/auth/api-auth.tsx:612` | `useMutation` calls `authService.resendVerification()`. |
| 3 | Auth service | `domain/src/api/auth.ts:264-266` | Calls `ensureReady()` first (one `GET /health` if the backend may be asleep). Then sends `POST /auth/email/resend` with `timeoutProfile: 'auth'`. |
| 4 | Transport | `domain/src/api/client.ts:194-326` | Creates the `X-Request-Id` `web_<32 hex>`. An AbortController fires at the profile timeout. |
| 5 | Timeout policy | `domain/src/api/timeouts.ts` | `read` 20 s; **`auth` 30 s**; `coldStart` 60 s. A warm backend (a response seen in the last 10 min) uses the `auth` value as it is. After `ensureReady()` succeeds, the backend counts as warm, so the POST gets **30 s**. |
| 6 | Same-origin proxy | `web/src/app/api/v1/[...path]/route.ts`, `domain/src/api/proxy.ts` | `maxDuration = 60` (Vercel function limit). The upstream timeout `API_PROXY_TIMEOUT_MS` defaults to 55 s and is capped there. A request for an unlisted operation gets a 404. A valid `x-request-id` is forwarded. If the browser disconnects, the proxy aborts its upstream fetch. |
| 7 | Contract and allowlist | `domain/src/api/generated/operations.ts:228-240`, `openapi.ts:307`, backend `openapi/routes.ts:130` | `resendVerificationEmail POST /auth/email/resend` is listed: session auth, rate limit 3 per hour per user, status 202, envelope response. The proxy recognises it, so the 404 path does not apply. |
| 8 | Backend request ID | `backend/api/src/bootstrap.ts:26-31` | A valid incoming `x-request-id` is kept and echoed back. Only 5xx errors log it (`common/api-exception.filter.ts:73`). Requests are not logged in general. |
| 9 | Controller | `backend/api/src/auth/auth.controller.ts` | Rate limit 3 per hour, `@HttpCode(202)`. It `await`s `auth.resendVerification()`, then returns `ok(null, 'Verification email sent')`. |
| 10 | Token | `backend/api/src/auth/auth.service.ts` | `issueToken` runs one transaction. It marks every unused `email_verify` token for the user as used, then creates a new one. The token is stored as a SHA-256 hash, valid for 24 h and usable once. **This happens before any attempt to send.** |
| 11 | Mail service | `backend/api/src/mail/mail.service.ts` | **Resend HTTPS** (when `RESEND_API_KEY` is set): `fetch` with `AbortSignal.timeout(10_000)`. **Otherwise nodemailer SMTP**, with no timeouts configured. **Every error is caught, logged as `Email to <masked> failed: …` and swallowed.** |
| 12 | Provider | Resend API, or the SMTP host on `SMTP_HOST:SMTP_PORT` | Not visible from the repository. |
| 13 | Response | Back through the proxy to the browser | `202` with `X-Request-Id`, or nothing if the browser has already given up. |

## 3. What triggers the warning (confirmed)

The text "The server did not confirm this action. It may still have completed, so check before trying again." has a single source: `domain/src/api/client.ts:240-243`. It is used only when **all** of the following are true:
- the method is not GET; **and**
- the failure category is `timeout`, meaning the client's own timer fired (`client.ts:228-231`); **or** it is `network`, meaning `fetch` rejected or the response body could not be read.

The following do **not** produce this text. An HTTP response from the proxy or backend, including the proxy's own 504 or 502, is classified by its status code:
- 502, 503 and 504 become `unavailable` (`errors.ts:165`);
- that is not an unknown outcome, so the user sees a different message: "Grooveli could not be reached, so nothing was sent…".

What the evidence shows:
- **The browser timed out on its own.** The request ended at exactly 30.00 s, which is the `auth` timeout. The proxy (55 s) and Vercel (60 s) could not have ended it, and a gateway 504 would have produced a different message.
- **Chrome's "Initial connection" label is not proof of a slow TCP connection.** Chrome labels the timing of a request it cancelled before any response arrived in ways that can mislead. The exact 30.00 s points to the client's AbortController instead.
- **Reaching the browser's Network panel does not mean the request reached Render.**

Unconfirmed point: the exact wording.
- The current resend button does not show the raw client text. On an unknown outcome it shows "We couldn't confirm whether your request reached Grooveli. Check your inbox for a new email before asking again." (`email-verification.tsx:69`, added in `c79d2c3`, 2026-12-05).
- The quoted wording therefore came from one of:
  - an older deployed build;
  - another surface;
  - the underlying error, for example in the console.
- The commit SHA of the Vercel deployment would settle this. It does not change the diagnosis: both texts come from the same 30 s client timeout.

## 4. Confirmed defects (source code)

| ID | Defect | Where | Effect |
|---|---|---|---|
| D1 | The email is sent synchronously inside the HTTP request. | `auth.service.ts` `sendVerification`, `auth.controller.ts` | A slow or stuck mail transport holds the resend (and signup) request open. |
| D2 | No SMTP timeouts are set, so nodemailer 6.10.1 defaults apply: connect **2 min**, greeting 30 s, socket **10 min**. | `mail.service.ts` `createTransport(...)` | A blocked port, which usually drops packets rather than refusing them, keeps the request waiting far beyond the browser's 30 s. |
| D3 | Delivery failures are swallowed and the endpoint still returns `202 "Verification email sent"`. (Logged earlier as BE-02; still open.) | `mail.service.ts` `catch`, `auth.controller.ts` | No caller can tell that sending failed. The frontend correctly says delivery is not confirmed, but has no failure signal to show. |
| D4 | Old links are invalidated before the send is attempted. | `auth.service.ts` `issueToken` | A failed or abandoned send leaves the user with **no** working link. Every attempt, including timed-out ones, also counts toward the 3-per-hour limit. |
| D5 | The mail settings and `APP_URL` are not checked at startup. (Logged earlier as BE-01; still open.) | `config/env.ts` | Missing values fall back silently to development defaults: `SMTP_HOST=localhost:1025`, `EMAIL_FROM=…@grooveli.local`, `APP_URL=http://localhost:3000`. Links would point to localhost, and sends would fail fast with ECONNREFUSED and be swallowed (D3). |
| D6 | Mail failure log lines do not include the request ID, and requests are not logged in general. | `mail.service.ts`, `bootstrap.ts` | `web_…` IDs can only be matched by time and path, not by ID. |
| D7 | Rate-limit counts are kept in memory (`ThrottlerModule.forRoot` with no storage set). | `app.module.ts` | Counts reset when Render restarts or spins the service down. This is minor and not a delivery cause. |

When the browser gives up, the backend still carries on. The proxy aborts its upstream fetch, but NestJS finishes the handler. The token is already replaced, and an email may still go out later or fail silently.

## 5. Suspected causes (hypotheses, not verified)

| # | Hypothesis | For | Against / unknown |
|---|---|---|---|
| H1 (leading) | **Production sends by SMTP from a Render free web service.** Render blocks outbound ports 25, 465 and 587 on free web services, so the connection hangs until nodemailer's 2-minute default. | Fits both symptoms (the 30 s timeout and no email). The block is in Render's docs: "Free web services can't send outbound network traffic on ports 25, 465, or 587" (render.com/docs/free). D2 explains why it hangs instead of failing fast. | The Render plan and whether `RESEND_API_KEY` is set are not known. |
| H2 | `RESEND_API_KEY` is set, but the `EMAIL_FROM` domain is not verified in Resend, or the key is invalid. Resend answers with a 4xx, which is swallowed. | Would explain missing emails earlier or on other attempts. | Resend calls are capped at 10 s, so this alone cannot explain the 30 s timeout. |
| H3 | No mail settings at all, so the development defaults apply (D5). | — | The send would fail within milliseconds and return 202 quickly. That does not match a 30 s hang. It would still explain missing emails on other attempts. |
| H4 | Something other than mail was slow: a cold start or the database. | Free-tier spin-up takes "about one minute" (Render docs). | `ensureReady()` checks `/health` before the POST, so the backend was probably awake. A slow database cannot be ruled out without logs. |
| H5 | `APP_URL` is wrong, so a delivered email links to localhost. | D5 | Affects link usefulness, not delivery. Check it together with H1–H3. |

## 6. Missing deployment evidence (needed for the root cause)

The hosted logs and provider dashboard are needed to establish the root cause. I have no access to any of them.

1. **Render service plan:** free or paid. A free plan means SMTP on ports 465/587 cannot work.
2. **Which Render variables are set (names only, never values):**
   - `RESEND_API_KEY`
   - `SMTP_HOST`
   - `SMTP_PORT`
   - `SMTP_SECURE`
   - `SMTP_USER`
   - `EMAIL_FROM`
   - `APP_URL`
3. **Render logs around the request time.** Look for:
   - `Mail` logger lines `Email to … failed: …`, for example `Connection timeout`, `Greeting never received` or `Resend HTTP 4xx`;
   - restart or spin-up lines.

   There is no request-ID log line to search for (D6), so search by timestamp.
4. **Vercel function log for `POST /api/v1/auth/email/resend`:**
   - duration and outcome (client aborted at about 30 s, or 504 at 55 s);
   - the commit SHA of the deployment (settles the wording question in §3).
5. **Resend dashboard (if used):**
   - the sending domain's verification status for the `EMAIL_FROM` domain;
   - the email log for the affected address.
6. **Request ID:** the supplied ID `web_11b2515a946947f694bcbaf931a29cd` has 31 hex characters, but the client generates 32. It may have been copied short, so search by prefix.

## 7. Recommended corrections (smallest production-safe first)

| Priority | Change | Code change? | Owner |
|---|---|---|---|
| 1 | Send production mail over **Resend HTTPS** (port 443, which Render allows):<br>• set `RESEND_API_KEY`;<br>• set `EMAIL_FROM` on a domain verified in Resend;<br>• set `APP_URL=https://grooveli-city.vercel.app`.<br>Alternatively, move the service to a paid Render plan before relying on SMTP. | No; configuration only (the Resend path already exists in `52eafcc`). | DevOps / backend |
| 2 | Set explicit SMTP timeouts, for example `connectionTimeout`, `greetingTimeout` and `socketTimeout` of about 10 s each. This keeps a request with a stuck transport below the browser's 30 s. | Yes, small | Backend |
| 3 | Check mail settings and `APP_URL` at startup in production (BE-01). | Yes, small | Backend |
| 4 | Report failure honestly instead of "sent" when sending fails (BE-02), or queue the send and report "queued". | Yes | Backend (contract change needs approval) |
| 5 | Keep previous links valid until a new email has actually been sent (D4). | Yes | Backend |
| 6 | Include the request ID in the mail failure log, and add a per-request access log line (D6). | Yes, small | Backend |
| 7 | Frontend: no change is needed for the root cause. Do **not** raise the `auth` timeout to cover a hanging send, because that would hide D1/D2. Optional, if the owner approves: confirm which build Vercel is serving. | No | Frontend (verify only) |

Once items 1–2 are in place, run the real-inbox acceptance steps in `docs/integration/RELEASE_CHECKLIST.md` (the "Real email delivery" item, still unticked).

## 8. Responsible teams

- **Backend and DevOps (root cause):**
  - the mail transport and its settings;
  - the Render plan and network policy;
  - Resend domain verification;
  - D1–D7.
- **Frontend:** no defect found in the resend flow. It behaves as designed:
  - one request at a time;
  - no automatic retry of a write;
  - an honest "unconfirmed" message.

  The frontend's part is verification (which build is deployed) and a re-test after the backend fix.

## 9. Final Git status

- Branch `Frontend-elsuraj`, HEAD `6eafbcd`, equal to `origin/main`.
- The working tree is unchanged by this investigation except for this new file (`?? frontend/docs/EMAIL_DELIVERY_DIAGNOSTIC_REPORT.md`): 66 entries (65 before).
- `backend/` and `packages/` are clean.
- `README.md` keeps only the owner's one-line change.
- Earlier work (G01–G06.1) is preserved.
- Nothing was committed, pushed or deployed.
