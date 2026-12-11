# Sitetracker MCP Server

A records-only MCP server for Sitetracker on Salesforce. It lets project teams use Claude Desktop or another stdio MCP client to ask questions about Project and Site records and their approved related records.

**Status: read-only sandbox pilot.** The records-only baseline and Project/Site workflows are merged. The TypeScript build and 22 offline tests passed for PR #4. Live sandbox verification, Docker deployment verification and interactive end-user sign-in are pending. [Project and Site workflows](https://github.com/Sportsbadger/mcp-server-sitetracker/pull/4)

## What you can ask

- “Find the North Bristol project and show me its status and key dates.”
- “Which high-priority risks and overdue issues are open on this project?”
- “What milestones are due in the next two weeks?”
- “Find Site S-17 and tell me which jobs are open.”
- “Give me a short project briefing with links to the key records.”

Search matches visible names by literal text and can match an IT-configured reference exactly. Related-record queries start from one visible Project or Site and check the configured direct lookup. Where configured fields support them, lists accept exact recorded status and severity values and an inclusive due-date range. DateTime ranges use UTC days. Related results include record links, and lists indicate when another page is available. The client composes a briefing from the record results.

## Tools

| Use | Tools |
| --- | --- |
| Find and read Projects | `sitetracker_find_projects`, `sitetracker_list_projects`, `sitetracker_get_project` |
| Read Project risks, issues and plans | `sitetracker_list_project_items` |
| Find and read Sites | `sitetracker_find_sites`, `sitetracker_get_site` |
| Read configured Site topics, such as jobs or inspections | `sitetracker_list_site_items` |
| Read other approved objects | `sitetracker_list_records`, `sitetracker_get_record` |

Tools are advertised according to the protected configuration. Lists default to 10 records and cap at 25 per page. Generic reads return ID and, when available, Name, with up to 20 additional requested direct fields. Related lists can include configured summary fields and flag when some are unavailable.

## Access and IT configuration

A read requires both **an IT-approved object** and **Salesforce access for the verified user**. The server uses that user's token for record queries, so Salesforce object permissions, field visibility and sharing apply. The pilot verifies the configured sandbox and expected user before reading records.

IT manages these files under `/etc/sitetracker-mcp/`. The directory and files must be root-owned, readable to the server, and protected from group and world writes. Use regular files and a real directory. Mount the directory read-only. Changes to the object or question mappings require a restart. Write approval and read-only changes are picked up while the server runs.

| File | Purpose |
| --- | --- |
| `allowed-objects.csv` | Required. Comma-separated Salesforce object API names with no header. Missing or invalid configuration disables the tools. |
| `project-questions.json` | Optional. Maps a Project or Site reference field and related topics to approved objects, direct lookup fields, summary fields and filters. Use verified sandbox API names. |
| `read-only` | Optional. Defaults to `true`. IT can set it to `false` for the deployed instance after approving the user. |
| `write-approved-users.csv` | IT-only approval list. Each row is one Salesforce organisation ID and user ID pair with no header. The pair must match the instance's configured IDs exactly. |

Example allowlist for Project and Site lookups:

```csv
sitetracker__Project__c,sitetracker__Site__c
```

Add every related object to the CSV before configuring its topic. Agents have no configuration override. The shipped MCP interface exposes record tools only. Apex, Flows, metadata administration, arbitrary SOQL and generic writes are out of scope. Multi-hop and multi-site queries are also outside the current slice. [Configuration examples and handover](docs/Sitetracker_MCP_Handover.md)

### Central IT control of read-only mode

Use IT's endpoint management system to deploy the protected policy files to managed machines. Mount the entire policy directory into the container, so the running server sees files replaced by IT. Keep the directory itself in place and replace individual files atomically with the required ownership and permissions.

Normal setup defaults to read-only. To approve a user centrally, deploy the exact `SITETRACKER_ORG_ID,SITETRACKER_USER_ID` pair in `write-approved-users.csv` and set `read-only` to `false`. To revoke a user, remove their pair. To lock all writes on a deployment, set `read-only` to `true`. The server rechecks the delivered policy on write-tool calls and when listing write tools. Changes apply without restarting once the device receives them. Clients that support MCP tool-list change notifications can refresh their displayed tools. If a machine is offline from endpoint management, delivery waits until it reconnects.

A missing, invalid or non-matching approval keeps the instance read-only. The pilot exposes read tools only. Future writes also need verification of the signed-in Salesforce user and the relevant permission and assignment checks. IT must retain control of the deployment, policy directory and credentials on managed machines.

## Build and run the sandbox pilot

Use **Node.js 22** and npm for a local build.

```sh
git clone https://github.com/Sportsbadger/mcp-server-sitetracker.git
cd mcp-server-sitetracker
npm ci --ignore-scripts
npm run build
npm test
```

The MCP entry point is `node dist/index.js`. For an isolated run, build the supplied Dockerfile from this repository:

```sh
docker build -t sitetracker-mcp:pilot .
```

Configure your stdio MCP client to launch the image with the following command and arguments. Replace both host path placeholders with IT-managed locations. Keep the environment file private and outside the repository.

```sh
docker run --rm -i \
  --env-file /path/to/private/sandbox.env \
  --mount type=bind,src=/path/to/it-config,dst=/etc/sitetracker-mcp,readonly \
  sitetracker-mcp:pilot
```

| Runtime setting | Value |
| --- | --- |
| `SITETRACKER_MODE` | `sandbox-read-only` |
| `SALESFORCE_CONNECTION_TYPE` | `Access_Token` |
| `SALESFORCE_INSTANCE_URL` | Exact HTTPS sandbox My Domain origin, with no trailing slash |
| `SITETRACKER_ORG_ID` and `SITETRACKER_USER_ID` | Expected sandbox organisation ID and expected Salesforce user ID |
| `SALESFORCE_API_VERSION` | API version in the form `62.0` |
| `SALESFORCE_ACCESS_TOKEN` | Securely provisioned sandbox access token for the expected user |

The pilot uses one provisioned user token per server process. The handover describes the pending live permission checks and longer-term sign-in work. [Handover and progress log](docs/Sitetracker_MCP_Handover.md)

## Upstream and licence

This repository is based on the Salesforce MCP Server by Tapas Mukherjee and is distributed under the MIT licence. [Upstream project](https://github.com/tsmztech/mcp-server-salesforce) · [Licence](LICENSE)

Report fork-specific issues here. [Issue tracker](https://github.com/Sportsbadger/mcp-server-sitetracker/issues)
