# Client "Your seats" page (`/seats`)

## At a Glance

* **Goal:** Give a client (the organization that receives seats) one page that shows the seats they have, what they received and when, what was returned, any offer still waiting, and who it is all from.
* **Why it matters:** Before this, a client only ever saw the one-time accept page. After accepting there was nowhere to look.
* **How it works:** The Broker serves one read-only page. The client signs in with Google, and the Broker shows the seats for one Google Cloud project if that Google account has access to the project.
* **What is done:** The page, the data route, the history record, the sender name setting, Google sign-in (shared with the accept page), and Python tests.
* **What is not verified:** Real Google sign-in and the page in a real browser. Both have only been tested with stand-ins.

## How the parts connect

```mermaid
flowchart LR
    Client["Client's browser"] -->|"1. Opens /seats?project=NUMBER"| Page["seats.html (static page)"]
    Page -->|"2. Sign in with Google"| Token["Sign-in token, kept in memory"]
    Token -->|"3. GET /api/client/seats, token in Authorization header"| Route["Broker seats route"]
    Route -->|"4. Does this account have access to this project?"| Check["Google (asked by the shared sign-in check)"]
    Route -->|"5. Read only"| Data["Allocations, seat history, completed returns"]
    Route -->|"6. Counts, pool names, dates"| Page
```

## What the client sees

| On screen | Where it comes from |
| :--- | :--- |
| **From** (who the seats are from) | The `SENDER_DISPLAY_NAME` setting. Never a billing account ID or a person's email. |
| **Seats you have now** | Current seat count per pool for this project. |
| **Offered, waiting for your answer** | Offers not yet accepted and not expired: how many seats, which pool, and the date to answer by. The offer cannot be opened from this page; the person it was sent to uses the invite link they received. |
| **Seats you received** | One dated line per accepted offer (new `seat_grants` record). |
| **Seats returned** | Returns the sender has completed. |
| Usage numbers (optional) | "Given to people" and "used in the last 30 days". Shown only if the client's own cleanup job reports them. Totals only. |

The page never shows names or emails of people at the client. The Broker does not hold them.

## Rules the code enforces

| Rule | How |
| :--- | :--- |
| Read-only | The route answers `GET` only and writes nothing. The page has no forms and makes one `GET` request. |
| One client never sees another | The sign-in check is asked about one specific project. The summary is built only from that project's records. |
| Nobody can tell if a client exists | Not signed in, expired sign-in, no access, unknown project, and malformed requests all get the same reply: `403 {"error": "We could not show seats for this sign-in."}` The sign-in is checked before any record is looked up. |
| No secrets in the address | The address holds only the project number, which is not a secret. The sign-in token travels in the `Authorization` header and is kept in memory only. |
| Rate limit | Uses the existing per-caller limit (`RATE_LIMIT_PUBLIC_PER_MINUTE`). Failed sign-ins also count against the failed sign-in limit (`RATE_LIMIT_AUTH_FAILURES_PER_MINUTE`), which is checked before Google is asked. |
| No accept link leaves the Broker here | The reply holds no approval token, accept link, or internal record ID. Viewing can never lead to accepting. |

## What changed, file by file

| File | Change |
| :--- | :--- |
| `broker/static/seats.html` | New page, same look as `approve.html`. Works on a phone. |
| `broker/broker_server.py` | New routes `GET /seats` and `GET /api/client/seats?project=NUMBER`. New `BrokerStore.get_client_seats()`. One line in `decide_allocation` records each accepted offer. New optional `sender_display_name` argument. The accept page and the seats page are now served by one helper, `_send_client_page`. |
| `broker/storage.py` | New `seat_grants` table (SQLite) and collection (Firestore): `id`, `allocationId`, `projectNumber`, `seats`, `acceptedAt`. Two new methods: `insert_seat_grant`, `list_seat_grants`. |
| `broker/terraform/buyer_broker/` | New `sender_display_name` variable, passed as `SENDER_DISPLAY_NAME`. |
| `broker/test_client_seats.py` | New tests. |
| `components/license/broker/` (GEM) | A **Copy Client Page** button on each client row, and `seats.html` added to the downloadable Broker bundles. |

The seats page does not add any sign-in code to `broker/auth.py`. It uses the check built for the accept page.

## Setting the sender name

```bash
# Local run
export SENDER_DISPLAY_NAME="Example Reseller"

# Terraform (terraform.tfvars)
sender_display_name = "Example Reseller"
```

If it is empty the page says **Your partner**. At most 100 characters.

## Who can open the page

**Rule: view access only.** A person can see a project's seats if they sign in with a Google account that can view that Google Cloud project. Accepting seats is stricter: it needs a project administrator.

| | Accept page (`/approve`) | Seats page (`/seats`) |
| :--- | :--- | :--- |
| Secret link needed | Yes | No |
| Must be the admin email the sender named | Yes | No |
| Access needed on the project | Administrator (Owner or IAM admin) | View |
| Setting that controls it | `RECIPIENT_REQUIRED_PERMISSION` | `CLIENT_VIEW_REQUIRED_PERMISSION` |
| Default | `resourcemanager.projects.setIamPolicy` | `resourcemanager.projects.get` |
| Can change anything | Yes (accept or decline) | No |

* The two settings are separate on purpose. To require an administrator for viewing too, set `CLIENT_VIEW_REQUIRED_PERMISSION=resourcemanager.projects.setIamPolicy` (Terraform: `client_view_required_permission`).
* The Broker asks Google whether the person holds the permission, using the person's own sign-in.
* The same settings switch sign-in on for both pages: `RECIPIENT_OAUTH_CLIENT_ID` and `REQUIRE_RECIPIENT_SIGNIN`. See [LICENSE_BROKER_CLIENT_SIGNIN.md](LICENSE_BROKER_CLIENT_SIGNIN.md).
* If sign-in is switched off (`REQUIRE_RECIPIENT_SIGNIN=false`, demos only) or not set up, the seats page refuses everyone.
* There is no link to revoke. The client controls who can view by controlling who has access to their own project.
* A waiting offer is shown but cannot be opened from this page. Only the person it was sent to can open it, with the invite link they received.

## What a stranger can still make the Broker do

The page is public, so anyone can send requests to the seats route. The order of checks keeps the cost low:

1. **Request shape** is checked locally. Free.
2. **Too many recent failed sign-ins from the same caller** stops the request before anything else happens.
3. **Token shape** is checked locally. Something that cannot be a Google sign-in token is refused and counted as a failed sign-in. Google is not contacted.
4. **Google is asked.** A rejected token or an account without access counts as a failed sign-in. "Google could not be reached" does not.

What remains:

* A caller who sends well-shaped junk tokens still causes one call to Google per request, up to the failed sign-in limit (default 20 a minute per caller).
* A caller with a real Google sign-in can ask about any project number. Each ask costs two calls to Google and, if they lack access, one failed sign-in.
* The Broker does not look up the project in its own records before asking Google. Doing so would be cheaper, but "known client" and "unknown project" would then take different amounts of time, which would reveal who is a client.
* Both limits are per running copy of the Broker and per caller address. Someone using many addresses is not stopped by them; that needs a limit in front of the Broker.

## Known limits

* **History starts now.** Seats accepted before this change have no dated line. They show as one line: "Received earlier (date not recorded)".
* **History is written right after seats move.** If that one write fails, the accept still succeeds and the seat totals stay right; the line shows as undated.
* **"Return everything" edge case.** If the sender schedules a full return and the client accepts more seats before it is processed, the "returned" number can be lower than what was actually returned. Seats held stays correct.
* **Offers that expired are not listed.** The client is not told an offer lapsed.
* **Every allowed page load asks Google.** Nothing about a sign-in is remembered, so each request makes two calls to Google.
* **No button to open an offer.** The original plan had one. It was removed because it gave the accept link to every viewer.

## Running the tests

```bash
python3 -m py_compile broker/*.py && python3 -W default -m unittest discover -s broker -p 'test_*.py' -v
```
