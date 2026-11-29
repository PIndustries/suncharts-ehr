# Clearinghouse connections

The engine supports Claim.MD and Stedi HTTP adapters, Office Ally/Availity SFTP
mailboxes and an operator-configured HTTPS gateway. Provider enrollment, account
mode, mailbox conventions and payer acceptance must be established separately.

## Claim.MD in the web application

Open **Clearinghouse → Clearinghouse API settings → Claim.MD connection**. Create
or choose the enrolled trading partner, then save its label, usage mode, AccountKey,
discovery start, initial ResponseID and polling interval.

Saved keys are encrypted and never returned or prefilled. The connection starts
disabled. Test the saved key against the fixed Claim.MD payer-directory service,
then explicitly enable delivery/retrieval. The authentication test sends no claim
or patient data; it does not prove enrollment, account mode or payer acceptance.

After retrieval is enabled, SunCharts checks claim responses and remittance
availability in the background. Each feed retains its own progress, so a closed
browser or a temporary outage does not require staff to start a new search.
The default interval is 60 seconds. The minimum configurable interval is 30
seconds. By default, routine calls pause once tracked use reaches 80 in a
rolling minute. On-demand checks and queued claim submissions can use the
remaining allowance, up to 100 calls. A rate-limit response delays further
calls for that key. Uncertain deliveries stay available for reconciliation.
If a claim already has an outstanding delivery, open **View existing delivery**
from the claim file. SunCharts withholds new copies of that file while the job is
open. If newer payer evidence changes whether a corrected claim can be sent,
review the earlier claim before exporting its corrected file.
For an unconfirmed Claim.MD delivery, use **Check delivery** on the claim row.
Enter the file or claim ID from Claim.MD. SunCharts checks saved responses for
that attempt, and records a matching receipt on the original delivery. If a
response has not arrived, record receipt only after verifying the same claim
in Claim.MD. A missing saved response leaves the delivery unconfirmed.

Workers using the same key in one EHR database share a usage counter. Set
`CLAIMMD_API_REQUESTS_PER_MINUTE` to the same value on every worker in that
installation. It defaults to 100 and bounds numeric values to 1 through 100.
Routine calls can use up to 80% of that allowance, rounded down. An allowance
of 1 reserves the only slot for staff actions and queued submissions.

Separate installations and tools maintain their own counters. For example,
set the allowance to 50 in development and 50 in production when both use
the same Claim.MD account and no other tool uses it. Each installation then
allows up to 40 routine calls in a rolling minute. Allocate a smaller share
when other clients use the same account.
[Claim.MD API](https://api.claim.md/)

Editing settings pauses automation. Credential/cursor changes create a new route
revision; original reports and delivery history retain their earlier identities.
Keys are not shared across saved connections. Back up the credential master key
as described in [operations](operations.md#credentials-and-backups).

## Eligibility provider and tax identity

An owner configures **Practice administration → Providers** and **Billing
organizations**. Eligibility selects the saved provider NPI and billing tax
identity; neither is fabricated from a patient record or a sample value. Tax IDs
are encrypted under the credential master key and displayed only by their last
four digits. Every change appends a masked, attributed revision. Deactivating an
organization preserves prior requests and prevents new selection.

The request pins both current directory versions. A disabled provider, foreign
tenant identity or changed version requires review before submission. NPI
validation checks format and checksum, not licensure or payer enrollment. The
optional provider last name/organization-name field remains explicitly reviewed;
a display name is not automatically split or substituted for a billing identity.

Eligibility history separates Claim.MD system/request failure from a payer
response. New failed checks retain HTTP status and bounded numeric diagnostic
codes, without raw system-error text or credentials. Older failures whose details
were not retained remain unexplained. HTTP403 may reflect an API rate restriction;
it is not automatically an invalid-key diagnosis. Payer messages and returned
benefits must be reviewed for service date and service type, and do not establish
payment or automatically change a recorded copay. See the [Claim.MD response
contract](https://docs.claim.md/docs/how-eligibility-responses-work-in-test-vs-production)
and [API guide](https://docs.claim.md/docs/test-account-quickstart-guide).

## Server-configured routes

Set `ENGINE_CLEARINGHOUSE_CONFIG` to a private JSON file for other adapters or
legacy environment-managed routes. Never put keys in that file: route entries
reference environment-variable names. The web workspace shows safe route metadata,
pause/resume, polling and retrieved evidence.

A file has `{"routes": [...]}` and is bounded to 64 KB. Keys are unique per tenant.
Enabled database connections are loaded across all tenants without a global
50-connection cutoff; account binding and credential uniqueness still apply.
Bind each actual provider account/mailbox to one route and tenant. API credentials
cannot be shared across configured routes; SFTP host/port/user combinations are
also unique. Different tenants must use separately authorized provider accounts.
Credential rotation must retain the same account; use a new route key when changing
accounts. Credentials and file paths are never included in browser responses.

Example Stedi route:

```json
{
  "key": "stedi-enrolled-test",
  "adapter": "stedi",
  "tenant_id": "00000000-0000-4000-8000-000000000001",
  "partner_id": "00000000-0000-4000-8000-000000000003",
  "usage": "T",
  "endpoint": "https://healthcare.us.stedi.com/2024-04-01/change/medicalnetwork/professionalclaims/v3/raw-x12-submission",
  "credential_env": "ENGINE_CLEARINGHOUSE_TOKEN_STEDI",
  "retrieval": {
    "start_at": "2026-10-01T00:00:00Z",
    "core_base": "https://core.us.stedi.com/2023-08-01",
    "interval_seconds": 60,
    "download_hosts": ["stedi-default-core-artifacts.s3.us-east-1.amazonaws.com"]
  }
}
```

API hosts and submit paths are pinned to published endpoints. Only explicit numeric
loopback HTTP test routes may override them. Stedi input retrieval permits a single
signed download hop to an explicitly listed AWS artifact hostname, over HTTPS.
It never forwards the API key on that hop, follows another redirect, persists the
signed URL, or follows arbitrary artifact URLs from discovery metadata. Provision
additional exact artifact hostnames only after validating them with the provider.

Example Claim.MD route (same common tenant/partner/usage fields as above):

```json
{
  "key": "claimmd-enrolled-test",
  "adapter": "claim_md",
  "tenant_id": "00000000-0000-4000-8000-000000000001",
  "partner_id": "00000000-0000-4000-8000-000000000004",
  "usage": "T",
  "endpoint": "https://svc.claim.md/services/upload/",
  "credential_env": "ENGINE_CLEARINGHOUSE_TOKEN_CLAIMMD",
  "retrieval": {
    "start_at": "2026-10-01T00:00:00Z",
    "claimmd_response_id": "0",
    "interval_seconds": 60
  }
}
```

Claim.MD uses its ResponseID position rather than start_at for discovery. The
initial response ID defaults to zero; subsequent positions come only from committed
provider responses. An exact empty JSON object from the status feed is a successful
empty poll and retains the saved ResponseID. An exact empty ERA page likewise
retains the saved ERAID; when ending a paginated scan, it completes only through
the highest ERAID already durably received on earlier pages. Missing cursors in
nonempty or malformed responses remain failures, with prior cursors retained.
`start_at` remains recorded as an operator review boundary.
A status response sets the claim status in three cases. An `A` from the clearinghouse
sender `CLMMD` only means the clearinghouse received the claim, so the claim stays
submitted. An `A` from another sender that carries a payer claim number in `sender_icn`
sets the claim accepted and records that number as the payer control number. Any `R`,
at the claim or message level, sets the claim rejected. None of these messages posts a
payment or touches a balance; payments still come from a reviewed remittance.
Known response
fields and each message are retained as canonical JSON, not converted to X12 or
claimed to be a byte-for-byte copy of the complete provider page. Unknown fields
are excluded. This adapter does not synthesize 277CAs or ERA payments from messages.

New claims receive an alphanumeric patient control number of at most 17 characters;
existing identifiers and their response matching remain unchanged. Claim.MD's
native submission currently supports original claims only. Replacement (frequency
7) and void (frequency 8) artifacts are rejected before queueing on a configured
Claim.MD route. Older queued unsupported artifacts are held before transmission,
with a deterministic preflight result, rather than an uncertain delivery result.

The background poller attaches response evidence only when a delivered submission
on the same tenant, route and partner has the exact Claim.MD file receipt or
provider `claimmd_id` receipt and
matching frozen control number, billing NPI, tax ID, member, payer, amount and
service date. Missing or ambiguous matches remain in the response inbox for
review; imported records are not automatically linked. Reused response IDs with
changed content fail the poll without advancing its cursor. Attachment appends
submission history and applies the claim status described above; it never changes
the ledger.

An upload response must identify exactly one claim with its frozen patient control
number and billing NPI. Numeric file receipts remain supported; if the file ID is
empty, a valid numeric `claimmd_id` can establish receipt instead. The `claimid`
field can echo the sender's control number and is not used as this provider ID.
A processing rejection still establishes delivery when those identities match;
it does not establish payer acceptance. Missing or mismatched receipt identifiers
leave delivery uncertain and require reconciliation before another send.
For primary claims, the documented `amount_paid` field reflects frozen patient
payments without reducing gross service charges. Historical claims without that
financial evidence omit the field rather than assuming zero.

Claim detail includes `tracking`: delivery and external-submission evidence,
linked responses, matching-date eligibility status, active remittance posting,
and each attached connection's last attempt, last success, next check and error
state. The encounter and claim views refresh this saved evidence while open.
A clearinghouse acknowledgment is labeled separately from an external sender;
staff review payer identity and the returned message before acting. Claim.MD
status `A`, a paid-looking message, and an adjudicated claim do not settle a balance.

Eligibility displays the payer's returned copay, coinsurance, deductible and
out-of-pocket benefits with service, network, coverage level, period and notes.
Dollar amounts and percentage values retain their documented units, including
zero. The check is bound to `request_snapshot.request.service_date`; older or
failed checks are not presented as current benefits. A completed request does
not establish active coverage, and benefits never overwrite the recorded copay.
A visit whose coverage records no copay at all may show a recent office-visit
copay from this evidence as the expected copay, always named as coming from the
insurer's check; see [billing](billing.md#copay-charges-insurance-claim-and-patient-statement).
The response format follows the [official Claim.MD API](https://api.claim.md/).

The account activity screens refresh Claim.MD's note feed by position. An account
with no notes answers without a usable `LastNoteID` — the field is absent, `null`
or blank — and a per-claim note lookup has no feed position at all. Each of those
shapes means "no notes yet": the saved position is kept, the refresh succeeds, and
staff see the empty list rather than an error. A position written as text is
accepted when it is a plain number, as Claim.MD documents; anything the engine
cannot read at all is reported in general terms in the server log, never on the
screen, and the notes and changes that did arrive are still stored and shown.


Example SFTP route; use `office_ally_sftp` or `availity_sftp` as appropriate:

```json
{
  "key": "officeally-enrolled-test",
  "adapter": "office_ally_sftp",
  "tenant_id": "00000000-0000-4000-8000-000000000001",
  "partner_id": "00000000-0000-4000-8000-000000000005",
  "usage": "T",
  "endpoint": "sftp://your-enrolled-host.example:22/provider-confirmed-upload-directory",
  "sftp": {
    "username_env": "ENGINE_CLEARINGHOUSE_SFTP_OFFICEALLY_USER",
    "private_key_env": "ENGINE_CLEARINGHOUSE_SFTP_OFFICEALLY_KEY_FILE",
    "known_hosts_env": "ENGINE_CLEARINGHOUSE_SFTP_OFFICEALLY_KNOWN_HOSTS_FILE",
    "inbox_dir": "/provider-confirmed-response-directory"
  },
  "retrieval": {"start_at":"2026-10-01T00:00:00Z","interval_seconds":60}
}
```

The *_KEY_FILE and *_KNOWN_HOSTS_FILE environment values are absolute paths to
regular files. Private keys must have private permissions. Pin the enrolled server's
SSH host key through an independently verified known_hosts file. The implementation
requires strict checking, disables password/interactive auth, ignores ambient SSH
configuration and agents, and uses a private temporary workspace. It uploads under
a temporary name and renames to the immutable submission filename after the write.
A successful transfer/rename proves mailbox delivery only. It does not prove file
processing, payer routing or claim acceptance. Ambiguous failures become `unknown`
and never automatically resend. Confirm that the enrolled mailbox accepts this
atomic rename workflow and the 837P filename before enabling it.

Discovery lists up to 1,000 safe filenames per mailbox and deduplicates immutable
names. Provider files must not be overwritten or reused under the same name.
The engine never deletes remote responses. Retention and archival with the provider
remain operator responsibilities. Response files are limited to 48 KB; large or
unsupported reports are held for review. Paths and filenames reject batch-command
metacharacters. Test/production isolation must use the correct enrolled mailbox;
full X12 envelopes are additionally checked against the route's usage indicator.
ST-only downloads rely on account/mailbox isolation and explicit native review.


## Delivery, acknowledgments and ERA retrieval

Release and queue each submission explicitly. Worker receipts are distinct from
technical acknowledgments and payer outcomes. SFTP transfer/rename proves mailbox
delivery only. Review retrieved 999/TA1/277CA evidence against its native submission;
unknown or unsupported reports remain held for review.

Durable cursors advance only after evidence is saved. Discovery and original-file
retrieval have separate state. Download failures retain a retry path. Pausing new
work does not recall an operation already leased to a worker.

Claim.MD response messages are canonical structured evidence, not synthesized X12
or automatically posted payments. Its ERA discovery/download path stages originals;
automatic remittance staging is a separate opt-in. Accounting still requires the
review and posting steps in [billing](billing.md#era-posting).

Ambiguous delivery cannot be blindly resent. Reconcile the original provider
receipt first. Credentials are pinned per attempt; changing a route cannot redirect
an uncertain request to a different account. Response files are limited to 48 KB;
large/unsupported reports require review. The engine does not delete remote files.

SFTP requires separately provisioned Unix OpenSSH public-key authentication and
strict host-key checking. Password-only mailboxes and unconfirmed provider-specific
REST APIs are not supported. See [contributor checks](../CONTRIBUTING.md#checks)
for the optional SSH fixture.
