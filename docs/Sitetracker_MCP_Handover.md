# Sitetracker MCP handover

Updated 10 December 2026. This is the running handover for the end-user product. Add a dated entry when scope, implementation, verification or deployment changes.

## Resume here

Repository: `Sportsbadger/mcp-server-sitetracker`. Start from `main`, which includes the merged [PR #3](https://github.com/Sportsbadger/mcp-server-sitetracker/pull/3) at `bf0918f675f35f8d412fdce5cf0e278cfcf43d6f`. The TypeScript build and all 16 offline tests passed on the PR branch. Live Salesforce sandbox and Docker deployment verification are pending.

The next milestone is to verify the merged build with authorised, non-admin sandbox users who have different Salesforce access. Check that an unlisted object is denied even when the user can read it in Salesforce, a listed object is denied when the user lacks object read access, and a listed object returns only the records and fields the user can read. Also verify that missing or invalid allowlist configuration disables the record tools. The pilot uses one operator-provisioned user token per server process. Interactive sign-in and token lifecycle remain open.

Suggested prompt for a new chat:

> Continue the Sitetracker MCP project. Read `docs/Sitetracker_MCP_Handover.md` from the latest `main` in `Sportsbadger/mcp-server-sitetracker`. PR #3 is merged. Pick up the sandbox verification milestone and keep the progress log current.

## Product scope

End users query Sitetracker records within their Salesforce permissions and the approved product scope. A later release may update specific fields on existing records when the signed-in user has the relevant verified assignment on the Project, Site or Enhanced Activity. The published tool surface is limited to named business record operations. Apex, Flows, metadata discovery, setup, arbitrary queries and generic API or data modification tools are out of scope.

## Where we are

| Item | Status |
|---|---|
| PR #1 baseline | Merged into `main` at `5e639dc`. Sandbox engineering prototype with a fixed integration user. |
| PR #2 field lookup | Superseded by the records-only scope. The compact response principle carries forward to record queries. |
| PR #3 records-only baseline | Merged into `main` on 10 December 2026. Includes the IT-managed object allowlist and read-only setting, plus per-user Salesforce access checks. |
| Record reads | `sitetracker_list_records` and `sitetracker_get_record` require an IT-approved object and use the authenticated user's Salesforce visibility. They return ID and, when available, Name. Both accept up to 20 additional direct fields. List defaults to 10 rows and caps at 25. Project-specific tools use the same checks and are advertised when Project is configured. |
| Authentication | Sandbox pilot uses a securely provisioned access token for one Salesforce user per process. The server verifies the expected sandbox and user before querying records. End-user sign-in, token lifecycle and launch isolation remain to be implemented. |
| Site and Enhanced Activity reads | The generic tools can read these objects once their API names are verified and IT adds them to the CSV, subject to Salesforce access. Dedicated workflows and relationship handling are pending. |
| Record updates | Deferred until the role-to-action policy, record and field permissions, allowed transitions, atomic enforcement and audit requirements have been agreed and tested. |

## First read slice

The build exposes compact record reads under the Salesforce sharing of the token's user. Confirm whether the product needs narrower assignment-based read visibility before rollout. The Sitetracker role records for such a policy still need to be identified.

Use the optional `fields` argument for values needed to answer the user's question. For example, pass `{"objectApiName":"sitetracker__Project__c","fields":["Status__c"]}` to the record list tool if this field exists and is readable in the sandbox. Salesforce field resolution runs internally under the user's token and the query uses that same token. Additional values appear in the response's `fields` object. A field that Salesforce does not expose to the current user, an invalid name or a Salesforce query denial rejects the request.

## IT-managed object allowlist

Create `/etc/sitetracker-mcp/allowed-objects.csv` in the same protected directory as `read-only`. Use a comma-separated list of object API names with no header, for example `sitetracker__Project__c,sitetracker__Site__c`. Whitespace around entries is allowed. The file and directory must be root-owned and must not be group- or world-writable or symlinks. Mount the directory read-only in the server and restart after changes. Missing, empty, unreadable, unsafe or malformed configuration disables the record tools. Agents have no configuration tool or environment override.

The CSV is the maximum scope. An unlisted object is denied before Salesforce is contacted. For an approved object, the server gets its internal describe and queries records using the verified user's token. Salesforce permissions, field visibility and sharing determine what the user can actually read. The fixed `Organization` identity check is internal to sandbox verification and is never returned to the agent. Neither the CSV nor the describe response is exposed through MCP.

The pilot accepts `SITETRACKER_MODE=sandbox-read-only`, `SALESFORCE_CONNECTION_TYPE=Access_Token`, `SALESFORCE_INSTANCE_URL` (exact sandbox origin), `SITETRACKER_ORG_ID`, `SITETRACKER_USER_ID`, `SALESFORCE_API_VERSION` and `SALESFORCE_ACCESS_TOKEN`. Supply the token through the operator's approved secret provisioning. Never include tokens, real organisation IDs or Salesforce records in this handover.

Use Node 22, `npm ci --ignore-scripts`, `npm run build` and `npm test` for offline verification. For the Docker image, use a clean build context and a new tag. Verify that the compiled runtime includes the records-only entry point and its adapter. Before live sandbox testing, verify the token flow and identity endpoints with the approved Salesforce app and test users. Compare results for users with different sharing and field permissions. A missing or inaccessible Project should return the same empty detail result.

## IT-managed read-only setting

The server reads `/etc/sitetracker-mcp/read-only` once at startup. The default is `true`. Missing, unreadable, unsafe or invalid configuration also keeps the write lock engaged. Only the exact value `false`, allowing surrounding whitespace, disables it. The file and its containing directory must be owned by root in the server environment and writable only by the owner. The server rejects symlinks for both the file and its containing directory.

IT should mount the protected directory read-only and restart the server to apply a change. Keep the launch configuration, credentials and container controls under IT ownership. Run the server as an unprivileged account and give agent processes no shell or container access capable of editing or replacing the managed deployment. The server provides no MCP operation, request option or environment-variable override for this setting.

The setting gates both discovery and dispatch of operations classified by the server as writes. The current registry contains only record reads. Setting it to `false` therefore exposes no additional tools today. Any future update operation still needs explicit registration and the verified role, record and field checks in this handover.

## Next development decisions

1. Agree the first useful Project questions and verify field access with users who have different Salesforce permissions. Define whether reads also need a Sitetracker assignment.
2. Implement and verify per-user sign-in and token lifecycle for the intended client. Test against authorised sandbox identities with distinct access.
3. Add Site and Enhanced Activity operations after confirming their relationships and record access rules.
4. Define the first permitted update as an action with an exact target type, role, field, allowed value or transition and audit outcome. Include direct versus inherited assignments and the result when access changes before commit.

## Progress log

| Date | Update |
|---|---|
| 25 Nov 2026 | Published the sandbox baseline in PR #1. The owner confirmed the merge. |
| 8 Dec 2026 | Opened draft PR #2 for targeted field lookup. Synthetic benchmark showed a smaller response for field search. |
| 9 Dec 2026 | Recorded the end-user, records-only scope and assignment-based requirements for future updates. Started the first sandbox Project-read slice from the merged baseline. |
| 9 Dec 2026 | TypeScript build and 10 offline tests passed, including validation, response projection, paging and rejection of a mismatched Salesforce identity. MCP stdio discovery and denial checks passed. Live sandbox and Docker verification are pending. |
| 9 Dec 2026 | Added optional Project fields governed by the authenticated user's Salesforce field visibility. Removed the fixed ID/name-only restriction for explicitly requested fields while retaining compact defaults. |
| 9 Dec 2026 | Added the IT-managed read-only setting, enabled by default. Discovery and dispatch share the same write guard. |
| 10 Dec 2026 | Added a protected CSV object allowlist and named record tools. The TypeScript build and all 16 offline tests passed, including denials for unlisted and inaccessible objects. |
| 10 Dec 2026 | PR #3 merged into `main` at `bf0918f`. The next milestone is live sandbox verification of object, field and record access with distinct user permissions. |
