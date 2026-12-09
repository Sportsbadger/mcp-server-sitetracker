/** Sitetracker v0.1: a deliberately narrow, fail-closed read-only boundary. */
export type JsonObject = Record<string, unknown>;
export interface Policy {
  origin: string;
  orgId: string;
  userId: string;
  apiVersion: string;
}
const id = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const fieldName = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const PROJECT_OBJECT = 'sitetracker__Project__c';
const MAX_EXTRA_FIELDS = 20;
const MAX_RESPONSE = 64 * 1024;
const MAX_UPSTREAM = 2 * 1024 * 1024;
const fail = (): never => { throw new Error('Request denied or unavailable.'); };
const object = (value: unknown): JsonObject => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  return value as JsonObject;
};
const string = (value: unknown): string => typeof value === 'string' ? value : fail();
const keys = (value: JsonObject, allowed: string[]) => {
  if (Object.keys(value).some(k => !allowed.includes(k))) fail();
};

/** Parse operator configuration once; no default org or implicit grants. */
export function loadPolicy(env: Record<string, string | undefined>): Policy {
  if (env.SITETRACKER_MODE !== 'sandbox-read-only') return fail();
  if (env.SALESFORCE_CONNECTION_TYPE !== 'Access_Token') return fail();
  const origin = string(env.SALESFORCE_INSTANCE_URL);
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !url.hostname.endsWith('.sandbox.my.salesforce.com')) return fail();
  const orgId = string(env.SITETRACKER_ORG_ID);
  const userId = string(env.SITETRACKER_USER_ID);
  if (!id.test(orgId) || !orgId.startsWith('00D') || !id.test(userId) || !userId.startsWith('005')) return fail();
  const apiVersion = string(env.SALESFORCE_API_VERSION);
  if (!/^\d{2}\.0$/.test(apiVersion)) return fail();
  return { origin, orgId, userId, apiVersion };
}

/** This registry is the complete MCP tool surface. */
const schema = (properties: JsonObject, required: string[] = []) => ({
  type: 'object' as const, properties, required, additionalProperties: false,
});
const fieldsSchema = {
  type: 'array',
  items: { type: 'string', pattern: fieldName.source },
  maxItems: MAX_EXTRA_FIELDS,
  description: 'Additional direct Project field API names. Salesforce controls field access for the signed-in user.',
};
export const tools = [
  {
    name: 'sitetracker_list_projects',
    access: 'read' as const,
    description: 'List a small page of Projects visible to the signed-in user.',
    inputSchema: schema({
      limit: { type: 'integer', minimum: 1, maximum: 25 },
      afterId: { type: 'string', pattern: id.source },
      fields: fieldsSchema,
    }),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_get_project',
    access: 'read' as const,
    description: 'Get a visible Project by record ID, with optional additional record fields.',
    inputSchema: schema({ projectId: { type: 'string', pattern: id.source }, fields: fieldsSchema }, ['projectId']),
    annotations: { readOnlyHint: true },
  },
];

type ProjectRequest = { fields: string[] } & (
  { kind: 'list'; limit: number; afterId?: string } |
  { kind: 'detail'; projectId: string }
);

function requestedFields(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_EXTRA_FIELDS) return fail();
  const fields = new Set<string>();
  for (const entry of value) {
    const field = string(entry);
    if (!fieldName.test(field)) return fail();
    const key = field.toLowerCase();
    if (key !== 'id' && key !== 'name') fields.add(key);
  }
  return [...fields];
}

export function validateRequest(name: string, input: unknown): ProjectRequest {
  if (name === 'sitetracker_list_projects') {
    const args = object(input === undefined ? {} : input);
    keys(args, ['limit', 'afterId', 'fields']);
    const limit = args.limit === undefined ? 10 : args.limit;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 25) return fail();
    const afterId = args.afterId === undefined ? undefined : string(args.afterId);
    if (afterId !== undefined && !id.test(afterId)) return fail();
    return { kind: 'list', limit, afterId, fields: requestedFields(args.fields) };
  }
  if (name === 'sitetracker_get_project') {
    const args = object(input);
    keys(args, ['projectId', 'fields']);
    const projectId = string(args.projectId);
    if (!id.test(projectId)) return fail();
    return { kind: 'detail', projectId, fields: requestedFields(args.fields) };
  }
  return fail();
}

const sameId = (actual: unknown, expected: string) =>
  typeof actual === 'string' && id.test(actual) && actual.slice(0, 15) === expected.slice(0, 15);

/** Bounded response parsing; redirects disabled to keep credentials on the approved origin. */
async function json(fetcher: typeof fetch, url: URL, init: RequestInit): Promise<JsonObject> {
  const response = await fetcher(url, { ...init, redirect: 'error' });
  if (!response.ok || !response.body) return fail();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let result = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_UPSTREAM) { await reader.cancel(); return fail(); }
      result += decoder.decode(value, { stream: true });
    }
    return object(JSON.parse(result + decoder.decode()));
  } finally { reader.releaseLock(); }
}

/** Use the operator-provisioned sandbox user token with a fixed GET-only API surface. */
export async function read(policy: Policy, request: ProjectRequest, accessToken: string, fetcher: typeof fetch = fetch): Promise<unknown> {
  if (!accessToken || /\s/.test(accessToken)) return fail();
  const signal = AbortSignal.timeout(30_000);
  const headers = { Authorization: `Bearer ${accessToken}` };
  const get = (path: string) => json(fetcher, new URL(path, policy.origin), { method: 'GET', headers, signal });
  // Userinfo may require an additional approved identity scope. If unavailable, fail closed.
  const identity = await get('/services/oauth2/userinfo');
  if (!sameId(identity.organization_id, policy.orgId) || !sameId(identity.user_id, policy.userId)) return fail();
  const base = `/services/data/v${policy.apiVersion}`;
  const query = (soql: string) => get(`${base}/query?${new URLSearchParams({ q: soql })}`);
  const org = await query('SELECT Id, IsSandbox FROM Organization LIMIT 1');
  if (!Array.isArray(org.records) || org.records.length !== 1) return fail();
  const row = object(org.records[0]);
  if (!sameId(row.Id, policy.orgId) || row.IsSandbox !== true) return fail();
  // Resolve requested names against this user's describe. Keep the schema
  // internal and execute the record query with the same Salesforce token.
  let fields: string[] = [];
  if (request.fields.length) {
    const describe = await get(`${base}/sobjects/${PROJECT_OBJECT}/describe`);
    if (describe.name !== PROJECT_OBJECT || describe.queryable !== true || !Array.isArray(describe.fields)) return fail();
    const available = new Map<string, string>();
    for (const value of describe.fields) {
      const field = string(object(value).name);
      if (fieldName.test(field)) available.set(field.toLowerCase(), field);
    }
    fields = request.fields.map(field => available.get(field) ?? fail());
  }
  const projection = `SELECT ${['Id', 'Name', ...fields].join(', ')} FROM ${PROJECT_OBJECT}`;
  if (request.kind === 'detail') {
    const result = await query(`${projection} WHERE Id = '${request.projectId}' LIMIT 1`);
    if (result.done !== true || !Array.isArray(result.records) || result.records.length > 1) return fail();
    if (result.records.length === 0) return { project: null };
    const project = projectRecord(result.records[0], fields);
    if (!sameId(project.id, request.projectId)) return fail();
    return { project };
  }

  const filter = request.afterId ? ` WHERE Id > '${request.afterId}'` : '';
  const result = await query(`${projection}${filter} ORDER BY Id LIMIT ${request.limit + 1}`);
  if (result.done !== true || !Array.isArray(result.records) || result.records.length > request.limit + 1) return fail();
  const projects = result.records.slice(0, request.limit).map(record => projectRecord(record, fields));
  const nextAfterId = result.records.length > request.limit ? projects[projects.length - 1].id : null;
  return { projects, nextAfterId };
}

function projectRecord(value: unknown, fields: string[]) {
  const row = object(value);
  const recordId = string(row.Id);
  if (!id.test(recordId)) return fail();
  const summary = { id: recordId, name: string(row.Name) };
  if (!fields.length) return summary;
  const projected = Object.fromEntries(fields.map(field => {
    if (!Object.prototype.hasOwnProperty.call(row, field)) return fail();
    return [field, row[field]];
  }));
  return { ...summary, fields: projected };
}

/** Do not emit raw upstream errors or partial payloads. */
export function resultText(value: unknown): string {
  const encoded = JSON.stringify(value);
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > MAX_RESPONSE) return fail();
  return encoded;
}
