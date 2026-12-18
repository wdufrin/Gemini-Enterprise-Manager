# License Broker: Google Sign-In on the Accept Page

## At a Glance

* **Goal:** Only the right person from the client's Google Cloud account can view, accept, or decline a seat offer.
* **Why it matters:** Before this, anyone holding the secret link could accept or decline on the client's behalf.
* **How it works:** The client needs **three** things: the secret link, a Google sign-in as the admin email the sender entered, and administrator rights on the target project.
* **What "done" looks like:** The Broker checks all three on the server before showing the offer and again before moving seats, and records who decided and when.
* **One manual step:** Someone must create an OAuth client ID in Cloud Console. Until then, accepting is switched off (see [Setup](#setup-one-time-by-hand)).

## What the Client Must Have

| # | Requirement | Checked how | If it fails |
| :-- | :--- | :--- | :--- |
| 1 | The secret link (`/approve?id=...#token=...`) | Same as before: one-time, expires, never in the query string | Same reply for every failure (`403`), whether or not the offer exists |
| 2 | Signed in as the **admin email the sender entered** | Google confirms the email; the Broker compares it (upper/lower case ignored) | "This Google account cannot be used for this offer" |
| 3 | That account is an **administrator of the target project** (by default) | The Broker asks Google "does this account hold permission X on project N?" using the client's own sign-in | Same message as row 2 |

The admin email is now **required** when a sender creates an offer.

## Flow

```mermaid
flowchart TD
    Open["Client opens the secret link"] --> Link{"Secret link valid?"}
    Link -- "No" --> Uniform["403: same reply for every case"]
    Link -- "Yes" --> Signed{"Signed in with Google?"}
    Signed -- "No" --> Ask["401: page shows 'Sign in with Google'"]
    Ask --> Signed
    Signed -- "Yes" --> Email{"Email matches the one the sender entered?"}
    Email -- "No" --> Wrong["403: wrong account, offer a different sign-in"]
    Email -- "Yes" --> Proj{"Account is a project administrator?"}
    Proj -- "No" --> Wrong
    Proj -- "Yes" --> Show["Show the offer"]
    Show --> Decide["Accept or Decline: all checks run again, then seats move"]
    Decide --> Audit["Record decidedBy (verified email) and decidedAt"]
```

The order matters. The secret link is always checked **first**, so a stranger without it learns nothing, and the Broker never contacts Google on a stranger's behalf.

## What the Client Grants

The Google sign-in window asks for the narrowest access that works:

| Scope | What it allows |
| :--- | :--- |
| `openid email` | Tell us the person's email address |
| `https://www.googleapis.com/auth/iam.test` | Ask Google "do I hold permission X?" and nothing else |

* It does **not** allow reading or changing anything in the client's Google Cloud account.
* The broad `cloud-platform` scope that GEM itself uses is **not** requested.
* The Broker uses the sign-in for one request, then drops it. It is never cached, stored, or logged.
* The Broker also checks the sign-in was issued for **this** Broker's OAuth client ID, so a sign-in the client gave to some other app cannot be replayed here.

## Setup (One Time, by Hand)

This part cannot be done from code.

1. In Cloud Console, open **APIs & Services -> Credentials** in the Broker's host project.
2. Create an **OAuth client ID** of type **Web application** (or reuse the one you created for GEM).
3. Under **Authorized JavaScript origins**, add the Broker's URL, for example `https://your-broker-host.example`.
4. On the **OAuth consent screen**, set the audience to **External**, so people outside your organization can sign in.
5. Add the `iam.test` scope to the consent screen. While the app is unverified, clients see a Google warning, or must be listed as test users.
6. Make sure the **Cloud Resource Manager API** is enabled in the project that owns the OAuth client. The Broker's Terraform enables it in the host project.
7. Give the client ID to the Broker:

```hcl
# broker/terraform/buyer_broker terraform.tfvars
recipient_oauth_client_id = "000000000000-example.apps.googleusercontent.com"
```

GEM's **Setup & Downloads -> Advanced Settings** has a **Client Sign-In OAuth Client ID** field that writes this line for you.

The client ID needs the Broker's URL, which only exists after the first deploy. So: deploy once (accepting is off), create the client ID, fill it in, and apply again.

## Settings

| Environment variable | Default | Meaning |
| :--- | :--- | :--- |
| `REQUIRE_RECIPIENT_SIGNIN` | `true` | Sign-in is required unless this is exactly `false`. Set `false` only for a demo. |
| `RECIPIENT_OAUTH_CLIENT_ID` | empty | The OAuth client ID from Setup. |
| `RECIPIENT_REQUIRED_PERMISSION` | `resourcemanager.projects.setIamPolicy` | Permission the client must hold on the project. The default requires a project administrator (Owner or IAM admin). Viewers and Editors are refused, and so is an admin whose custom role lacks this permission. Use `resourcemanager.projects.get` to accept anyone who can view the project. |
| `RECIPIENT_OAUTH_SCOPES` | `openid email https://www.googleapis.com/auth/iam.test` | Scopes the page asks for. Change only if Google refuses the default. |

Each has a matching Terraform variable in `broker/terraform/buyer_broker/`: `require_recipient_signin`, `recipient_oauth_client_id`, `recipient_required_permission`, `recipient_oauth_scopes`.

What happens in each combination:

| `REQUIRE_RECIPIENT_SIGNIN` | Client ID set? | Result |
| :--- | :--- | :--- |
| `true` (default) | Yes | Sign-in enforced. Admin email required on new offers. |
| `true` (default) | No | Broker runs, but **nobody can accept or decline**. The page says sign-in is not set up yet. |
| `false` | Either | Old behaviour: the secret link alone is enough. A warning is logged at start-up. The admin email is optional again, and GEM shows it as optional. |

Offers created **before** this change without an admin email cannot be accepted while sign-in is on. Cancel them and create new ones.

## What Changed for Developers

| File | Change |
| :--- | :--- |
| `broker/auth.py` | New `ClientAuthVerifier` and `GoogleClientAuthVerifier`. `verify_client(token, project_number, expected_email)` checks email **and** project; an empty email is refused, so the email check cannot be skipped by accident. `verify_client_project_only(token, project_number)` is the explicit project-only check for pages with no named email. Appended at the end; nothing existing was edited. |
| `broker/broker_server.py` | `/approval` and `/decide` call the check after the secret link passes. New `decidedBy` field. New settings read in `main()`. |
| `broker/storage.py` | New `decidedBy` field on allocations (SQLite column added automatically on start-up). |
| `broker/static/approve.html` | "Sign in with Google" step, wrong-account message, "Use a different account". |
| `broker/test_client_signin.py` | New tests. Google's servers are faked. |

### Replies the page understands

These are only ever sent **after** the secret link has passed.

| Status | `code` | Meaning |
| :--- | :--- | :--- |
| `401` | `SIGN_IN_REQUIRED` | No Google sign-in was sent. |
| `401` | `SIGN_IN_EXPIRED` | Sign-in expired, was altered, or was issued for another app. |
| `403` | `WRONG_ACCOUNT` | Genuine sign-in, but wrong email or not enough access to the project. Includes `signedInAs` (the caller's own email). Never says which email or project was expected. |
| `403` | `SIGN_IN_UNAVAILABLE` | Sign-in is required but no client ID is configured. Sent whether or not a sign-in was attached. |
| `503` | `SIGN_IN_CHECK_FAILED` | Google could not complete the check (outage, throttling, or the API is switched off). Nothing moved; try again. Does not count as a failed sign-in. |

### Page security policy (what was loosened)

Only when sign-in is on **and** a client ID is set, the page's Content-Security-Policy additionally allows Google's sign-in library, all under `https://accounts.google.com/gsi/`:

| Directive | Before | Added |
| :--- | :--- | :--- |
| `script-src` | `'unsafe-inline'` | `https://accounts.google.com/gsi/client` |
| `style-src` | `'unsafe-inline'` | `https://accounts.google.com/gsi/style` |
| `connect-src` | `'self'` | `https://accounts.google.com/gsi/` |
| `frame-src` | (blocked) | `https://accounts.google.com/gsi/` |

Everything else is unchanged, including `default-src 'none'` and `frame-ancestors 'none'`. With sign-in off, the original policy is sent unchanged.

## Not Yet Verified

* **No live sign-in has been run.** There is no OAuth client ID yet, so the browser sign-in window, the consent screen, and the real Google replies are untested. Tests use a fake Google.
* **`iam.test` scope.** Google's documentation lists it for the project permission check. It has not been tried with a real sign-in. If Google refuses it, set `RECIPIENT_OAUTH_SCOPES` to use `https://www.googleapis.com/auth/cloud-platform.read-only` instead (broader: read access).
* **A real second organization.** A client in another organization, including one whose administrators block outside apps, has not been tried.
* **The page's JavaScript and the GEM form change** were not run: there is no browser or Node on the build machine.
* **Terraform** additions were not validated: Terraform is not installed on the build machine.
