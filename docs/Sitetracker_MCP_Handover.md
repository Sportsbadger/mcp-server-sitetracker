# Sitetracker MCP handover

Updated 11 December 2026. This is the running handover for the end-user product. Add a dated entry when scope, implementation, verification or deployment changes.

## Resume here

Repository: `Sportsbadger/mcp-server-sitetracker`. Start from `main`, which includes [PR #4](https://github.com/Sportsbadger/mcp-server-sitetracker/pull/4) for Project and Site questions and [PR #5](https://github.com/Sportsbadger/mcp-server-sitetracker/pull/5) at `8a5af55604377651371f3d5bf16af3c59d0c5924` for live, IT-managed write approvals. The TypeScript build and all 24 offline tests passed on the PR #5 branch. The pilot exposes read tools only.

The next milestone is to verify the merged build with authorised, non-admin sandbox users who have different Salesforce access. Check that an unlisted object is denied even when the user can read it in Salesforce, a listed object is denied when the user lacks object read access, and a listed object returns only the records and fields the user can read. Also verify that missing or invalid allowlist configuration disables the record tools. The pilot uses one operator-provisioned user token per server process. Interactive sign-in and token lifecycle remain open. In parallel, verify central policy delivery on a managed test device and confirm configuration changes are picked up without restarting the container. Live sandbox and Docker rollout remain pending.

Suggested prompt for a new chat:

> Continue the Sitetracker MCP project. Read `docs/Sitetracker_MCP_Handover.md` from the latest `main` in `Sportsbadger/mcp-server-sitetracker`. PRs #4 and #5 are merged. Pick up the sandbox and managed-device verification milestones and keep the progress log current.

## Product scope

End users query Sitetracker records within their Salesforce permissions and the approved product scope. A later release may update specific fields on existing records when the signed-in user has the relevant verified assignment on the Project, Site or Enhanced Activity. The published tool surface is limited to named business record operations. Apex, Flows, metadata discovery, setup, arbitrary queries and generic API or data modification tools are out of scope.

## First-release user questions

The first release helps a project team member ask questions about the content of a specific project and its related records. The following are proposed workflows and acceptance examples.

| Capability | Example question | Expected answer |
|---|---|---|
| Find a project | “Find project North Bristol” | Match by project name or reference. If multiple visible projects match, ask the user to choose. |
| Project overview | “What is the status of this project?” | Return the available status, owner, key dates and a link or reference to the project. |
| Risks | “What are the high-priority open risks?” | Show recorded risks matching the filters, with available rating, owner, mitigation and due date. |
| Issues | “What issues are open or overdue, and who owns them?” | Show recorded issues, with available severity, owner, status and due date. |
| Plan and milestones | “What's due in the next two weeks, and what's late?” | Use recorded activities or milestones, dates and statuses. Show dependencies and blockers where those relationships are verified and visible. |
| Project briefing | “Give me a quick update before the project call” | Combine the project overview, priority risks, overdue issues and next milestones in a short summary. Link to the records behind the key points. |

### Answer and access rules

- Every related object must be on the IT-managed CSV and readable by the Salesforce user. Record sharing and field visibility apply to every read. Keep the release read-only.
- Resolve the project before reading related records. Use verified project relationships and bounded server-side filters for status, owner, severity and date as applicable. Request only the fields needed.
- Ground answers in recorded values. Report the date range used and whether a list is partial. Treat risk and issue counts as counts of matching visible records. Call a count exact only when the query supports that claim.
- Use the same outcome for an inaccessible and an absent record. If a source is unavailable or a page was truncated, describe the limitation before drawing conclusions. Avoid implying that there are no risks or issues when the check could not be completed.
- Review source objects, relationships, status values and fields in the sandbox. Project search and project-scoped reads are implemented on the development branch. The risk, issue and plan API names and mappings remain to be verified against the sandbox.

Recommended first slice: project lookup, then one project's overview, open risks, open issues and upcoming milestones. Add the combined briefing once those underlying answers are verified.

## Project question tools and configuration

- `sitetracker_find_projects` searches visible Project names by literal text and matches an optional configured reference field by exact value. It returns bounded matches with record links. Use `sitetracker_get_project` with visible fields for the overview.
- `sitetracker_list_project_items` accepts a Project ID and a configured `risk`, `issue` or `plan` topic. Optional filters are exact recorded `status` and `severity` values, plus the inclusive `dueFrom` and `dueThrough` dates. DateTime fields use UTC days. Filters require visible, compatible Salesforce fields. Use the continuation ID with the same filters to read further pages. A `partialFields` flag means some configured summary fields are unavailable.
- Claude can compose a briefing from the Project overview and the relevant topic lists. Treat a denied source as unavailable and a continued page as partial. Risk ordering is based on recorded values and the records actually read. There is no dependency traversal or dedicated briefing endpoint in this slice.

IT may add `/etc/sitetracker-mcp/project-questions.json` to the existing protected, root-owned configuration directory and restart the server. The file uses the same protection as the object allowlist. Example values below are placeholders and must be replaced with verified API names. Include each mapped object and Project in `allowed-objects.csv`. Each topic supports one direct, filterable lookup to Project. Configure plan against the object that holds the intended milestones or activities in the sandbox.

```json
{
  "referenceField": "ExampleProjectReference__c",
  "risk": {
    "objectApiName": "ExampleRisk__c",
    "projectField": "ExampleProjectLookup__c",
    "fields": ["ExampleStatus__c", "ExampleSeverity__c", "ExampleOwner__c", "ExampleMitigation__c"],
    "statusField": "ExampleStatus__c",
    "severityField": "ExampleSeverity__c",
    "dueDateField": "ExampleDueDate__c"
  }
}
```

Add `issue` and `plan` using the same structure. Configure only the optional filters each topic supports. Project name search is available when Project is allowlisted. The related-items tool is available when at least one topic is configured and Project is allowlisted. A malformed protected mapping disables startup policy rather than guessing. Confirm each mapped field and lookup using a sandbox user with appropriate read access.

## Site questions

Users can start with a Site name or configured reference, read its visible details, then ask about related records. For example, “Find Site S-17 and tell me which jobs are open” uses `sitetracker_find_sites`, `sitetracker_get_site` and `sitetracker_list_site_items`. A Site briefing can combine the Site's details with one or more configured topics. The same bounded pagination, status, severity and date filters apply when the topic supports them.

Add a `site` section to the protected `project-questions.json` file. Example names below are placeholders. IT must include `sitetracker__Site__c` and each mapped object in `allowed-objects.csv`, and verify the direct Site lookup in the sandbox.

```json
{
  "site": {
    "referenceField": "ExampleSiteReference__c",
    "topics": {
      "jobs": {
        "objectApiName": "ExampleJob__c",
        "siteField": "ExampleSiteLookup__c",
        "fields": ["ExampleStatus__c", "ExampleDueDate__c"],
        "statusField": "ExampleStatus__c",
        "dueDateField": "ExampleDueDate__c"
      }
    }
  }
}
```

The optional Site reference is matched exactly. Topic keys are lower-case identifiers such as `jobs` or `inspections`. The tool advertises configured topic keys, while actual reads require the user's Salesforce access to the Site and related records. Keep existing Project mappings alongside the Site section. This slice reads direct Site relationships and lets Claude combine several topic results for one Site. Multi-hop joins and queries across many Sites remain out of scope.

## Where we are

| Item | Status |
|---|---|
| PR #1 baseline | Merged into `main` at `5e639dc`. Sandbox engineering prototype with a fixed integration user. |
| PR #2 field lookup | Superseded by the records-only scope. The compact response principle carries forward to record queries. |
| PR #3 records-only baseline | Merged into `main` on 10 December 2026. Includes the IT-managed object allowlist and read-only setting, plus per-user Salesforce access checks. |
| Record reads | `sitetracker_list_records` and `sitetracker_get_record` require an IT-approved object and use the authenticated user's Salesforce visibility. They return ID and, when available, Name. Both accept up to 20 additional direct fields. List defaults to 10 rows and caps at 25. Project-specific tools use the same checks and are advertised when Project is configured. |
| Authentication | Sandbox pilot uses a securely provisioned access token for one Salesforce user per process. The server verifies the expected sandbox and user before querying records. End-user sign-in, token lifecycle and launch isolation remain to be implemented. |
| Site and Enhanced Activity reads | PR #4 adds dedicated Site search, detail and direct related-record reads. Enhanced Activity can be configured as a related topic if the approved object has the required direct lookup. Sandbox schema verification is pending. |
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

The default is `true`. To disable the write lock, IT must set `/etc/sitetracker-mcp/read-only` to `false` and approve the specific Salesforce organisation and user in `/etc/sitetracker-mcp/write-approved-users.csv`. Each approval row has the exact configured organisation ID and user ID separated by a comma, with no header. Use the same ID length and spelling as the instance configuration. Missing, unreadable, unsafe or invalid files and non-matching approvals leave the write lock engaged. These files and their containing directory must be owned by root. The server rejects symlinks and group or world writes.

IT should deploy the files using its central endpoint management system. Mount the protected directory read-only and keep the mounted directory in place. Publish updates by atomically replacing the individual policy files with the required ownership and permissions. Keep the launch configuration, credentials and container controls under IT ownership. Run the server as an unprivileged account and give agent processes no shell or container access capable of editing or replacing the managed deployment. The server provides no MCP operation, request option or environment-variable override for this setting.

The server rereads these files on write-tool discovery and dispatch. To revoke approval, remove the matching row or restore `read-only` to `true`. Revocation applies to the next write call after delivery without a server restart. With write tools registered, the server checks the policy every five seconds to send a tool-list change notification to compatible clients. A cached client tool list has no bearing on dispatch. Delivery speed depends on the IT platform and device connectivity. The current registry contains only reads. Any future update must verify the active Salesforce identity and recheck the live approval immediately before sending a mutation, alongside the role, record and field checks in this handover.

## Next development decisions

1. Verify the sandbox object, field and record access controls. Map the first-release Project, Risk, Issue and plan workflows to verified object API names and relationships. Define whether reads also need a Sitetracker assignment.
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
| 10 Dec 2026 | Defined the proposed first-release user questions for project details, risks, issues, plans and briefings. Sandbox schema mapping and implementation are pending. |
| 10 Dec 2026 | Implemented Project name/reference lookup and configurable project-scoped reads for risks, issues and plans. TypeScript build and all 20 offline tests passed. The org mappings and live sandbox behaviour remain unverified. |
| 10 Dec 2026 | Extended PR #4 with Site search, Site detail and configurable Site topics. TypeScript build and all 22 offline tests passed. Real Site reference and related lookup mappings remain to be verified. |
| 11 Dec 2026 | Documented the setup default and added IT approval for an exact Salesforce organisation and user pair before the effective read-only lock can be disabled. |
| 11 Dec 2026 | Made IT-managed write approval and read-only mode live. Central policy delivery can grant or revoke approval without restarting the MCP server. |
| 11 Dec 2026 | PR #5 merged into `main` at `8a5af55`. All 24 offline tests passed on the PR branch. Live sandbox and managed-device verification remain pending. |
