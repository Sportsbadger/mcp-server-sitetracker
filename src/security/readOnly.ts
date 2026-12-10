/** Sitetracker v0.1: a deliberately narrow, fail-closed read-only boundary. */
export type JsonObject = Record<string, unknown>;
export interface Policy {
  origin: string;
  orgId: string;
  userId: string;
  apiVersion: string;
  allowedObjects: ReadonlyMap<string, string>;
  referenceField?: string;
  topics: ReadonlyMap<string, Topic>;
  siteReferenceField?: string;
  siteTopics: ReadonlyMap<string, Topic>;
}
interface Topic {
  objectApiName: string;
  parentField: string;
  fields: string[];
  statusField?: string;
  severityField?: string;
  dueDateField?: string;
}
const id = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/;
const fieldName = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const PROJECT_OBJECT = 'sitetracker__Project__c';
const SITE_OBJECT = 'sitetracker__Site__c';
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
export function loadPolicy(env: Record<string, string | undefined>, objectCsv?: string, questionJson?: string): Policy {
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
  const allowedObjects = new Map<string, string>();
  for (const entry of string(objectCsv).trim().split(',')) {
    const name = entry.trim();
    if (!fieldName.test(name)) return fail();
    allowedObjects.set(name.toLowerCase(), name);
  }
  const topics = new Map<string, Topic>();
  const siteTopics = new Map<string, Topic>();
  let referenceField: string | undefined;
  let siteReferenceField: string | undefined;
  if (questionJson !== undefined) {
    const mapping = object(JSON.parse(questionJson));
    keys(mapping, ['referenceField', 'risk', 'issue', 'plan', 'site']);
    referenceField = optionalField(mapping.referenceField);
    for (const kind of ['risk', 'issue', 'plan']) {
      if (mapping[kind] === undefined) continue;
      topics.set(kind, parseTopic(mapping[kind], 'projectField', allowedObjects));
    }
    if (mapping.site !== undefined) {
      const site = object(mapping.site);
      keys(site, ['referenceField', 'topics']);
      siteReferenceField = optionalField(site.referenceField);
      for (const [name, value] of Object.entries(object(site.topics ?? {}))) {
        if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) return fail();
        siteTopics.set(name, parseTopic(value, 'siteField', allowedObjects));
      }
    }
  }
  return { origin, orgId, userId, apiVersion, allowedObjects, referenceField, topics, siteReferenceField, siteTopics };
}

function parseTopic(value: unknown, lookupKey: 'projectField' | 'siteField', allowed: ReadonlyMap<string, string>): Topic {
  const topic = object(value);
  keys(topic, ['objectApiName', lookupKey, 'fields', 'statusField', 'severityField', 'dueDateField']);
  return {
    objectApiName: allowed.get(string(topic.objectApiName).toLowerCase()) ?? fail(),
    parentField: optionalField(topic[lookupKey]) ?? fail(),
    fields: requestedFields(topic.fields),
    statusField: optionalField(topic.statusField),
    severityField: optionalField(topic.severityField),
    dueDateField: optionalField(topic.dueDateField),
  };
}

function optionalField(value: unknown): string | undefined {
  if (value === undefined) return;
  const name = string(value);
  if (!fieldName.test(name)) return fail();
  return name.toLowerCase();
}

/** This registry is the complete MCP tool surface. */
const schema = (properties: JsonObject, required: string[] = []) => ({
  type: 'object' as const, properties, required, additionalProperties: false,
});
const fieldsSchema = {
  type: 'array',
  items: { type: 'string', pattern: fieldName.source },
  maxItems: MAX_EXTRA_FIELDS,
  description: 'Additional direct field API names. Salesforce controls field access for the signed-in user.',
};
const objectNameSchema = { type: 'string', pattern: fieldName.source };
const listProperties = {
  limit: { type: 'integer', minimum: 1, maximum: 25 },
  afterId: { type: 'string', pattern: id.source },
  fields: fieldsSchema,
};
const relatedProperties = {
  ...listProperties,
  status: { type: 'string', maxLength: 80 }, severity: { type: 'string', maxLength: 80 },
  dueFrom: { type: 'string', format: 'date' }, dueThrough: { type: 'string', format: 'date' },
};
export const tools = [
  {
    name: 'sitetracker_list_projects',
    access: 'read' as const,
    requiredObject: PROJECT_OBJECT,
    description: 'List a small page of Projects visible to the signed-in user.',
    inputSchema: schema(listProperties),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_get_project',
    access: 'read' as const,
    requiredObject: PROJECT_OBJECT,
    description: 'Get a visible Project by record ID, with optional additional record fields.',
    inputSchema: schema({ projectId: { type: 'string', pattern: id.source }, fields: fieldsSchema }, ['projectId']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_find_projects',
    access: 'read' as const,
    requiredObject: PROJECT_OBJECT,
    description: 'Find visible Projects by name or configured reference. Ask the user to choose if multiple Projects match.',
    inputSchema: schema({ ...listProperties, search: { type: 'string', minLength: 1, maxLength: 80 } }, ['search']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_list_project_items',
    access: 'read' as const,
    requiredObject: PROJECT_OBJECT,
    requiresTopics: 'project' as const,
    description: 'Read a Project’s configured risks, issues or plan records. For a briefing, combine the Project detail with relevant lists. Report unavailable sources and partial pages.',
    inputSchema: schema({
      ...relatedProperties, projectId: { type: 'string', pattern: id.source },
      topic: { type: 'string', enum: ['risk', 'issue', 'plan'] },
    }, ['projectId', 'topic']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_find_sites',
    access: 'read' as const,
    requiredObject: SITE_OBJECT,
    description: 'Find visible Sites by name or configured reference.',
    inputSchema: schema({ ...listProperties, search: { type: 'string', minLength: 1, maxLength: 80 } }, ['search']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_get_site',
    access: 'read' as const,
    requiredObject: SITE_OBJECT,
    description: 'Read a visible Site by ID, with optional direct record fields.',
    inputSchema: schema({ siteId: { type: 'string', pattern: id.source }, fields: fieldsSchema }, ['siteId']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_list_site_items',
    access: 'read' as const,
    requiredObject: SITE_OBJECT,
    requiresTopics: 'site' as const,
    description: 'Read related records for one visible Site, by IT-configured topic. Use these records with the Site detail to answer site questions. Report unavailable sources and partial pages.',
    inputSchema: schema({
      ...relatedProperties, siteId: { type: 'string', pattern: id.source },
      topic: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,39}$' },
    }, ['siteId', 'topic']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_list_records',
    access: 'read' as const,
    description: 'List a small page of records from an IT-approved object visible to the signed-in user.',
    inputSchema: schema({ objectApiName: objectNameSchema, ...listProperties }, ['objectApiName']),
    annotations: { readOnlyHint: true },
  },
  {
    name: 'sitetracker_get_record',
    access: 'read' as const,
    description: 'Get one visible record from an IT-approved object by record ID.',
    inputSchema: schema({ objectApiName: objectNameSchema, recordId: { type: 'string', pattern: id.source }, fields: fieldsSchema }, ['objectApiName', 'recordId']),
    annotations: { readOnlyHint: true },
  },
];

type RecordRequest = { objectApiName: string; resultType: 'project' | 'site' | 'record'; fields: string[] } & (
  { kind: 'list'; limit: number; afterId?: string; search?: string; related?: RelatedRequest } |
  { kind: 'detail'; recordId: string }
);
type RelatedRequest = { scope: 'project' | 'site'; topic: string; parentId: string; status?: string; severity?: string; dueFrom?: string; dueThrough?: string };

function filterText(value: unknown): string {
  const text = string(value).trim();
  if (!text || text.length > 80 || /[\u0000-\u001f\u007f]/u.test(text)) return fail();
  return text;
}

function optionalDate(value: unknown): string | undefined {
  if (value === undefined) return;
  const date = string(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1700-01-01' || date > '3999-12-30') return fail();
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return fail();
  return date;
}

function requestedFields(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_EXTRA_FIELDS) return fail();
  const fields = new Set<string>();
  for (const entry of value) {
    const field = string(entry);
    if (!fieldName.test(field)) return fail();
    const key = field.toLowerCase();
    if (key !== 'id') fields.add(key);
  }
  return [...fields];
}

export function validateRequest(name: string, input: unknown, policy: Policy): RecordRequest {
  if (!tools.some(tool => tool.name === name)) return fail();
  const args = object(input === undefined ? {} : input);
  const find = name === 'sitetracker_find_projects' || name === 'sitetracker_find_sites';
  const related = name === 'sitetracker_list_project_items' || name === 'sitetracker_list_site_items';
  const site = name === 'sitetracker_find_sites' || name === 'sitetracker_get_site' || name === 'sitetracker_list_site_items';
  const scope = site ? 'site' : 'project';
  const parentObject = site ? SITE_OBJECT : PROJECT_OBJECT;
  const parentIdArg = site ? 'siteId' : 'projectId';
  const resultType = related || name === 'sitetracker_list_records' || name === 'sitetracker_get_record' ? 'record' : scope;
  const topic = related ? (site ? policy.siteTopics : policy.topics).get(string(args.topic)) ?? fail() : undefined;
  if (related && !policy.allowedObjects.has(parentObject.toLowerCase())) return fail();
  const requestedObject = topic?.objectApiName ?? (resultType === 'record' ? string(args.objectApiName) : parentObject);
  const objectApiName = policy.allowedObjects.get(requestedObject.toLowerCase()) ?? fail();
  const common = { objectApiName, resultType, fields: requestedFields(args.fields) } as const;
  const objectArgs = resultType !== 'record' || related ? [] : ['objectApiName'];
  if (find || related || name === 'sitetracker_list_projects' || name === 'sitetracker_list_records') {
    keys(args, ['limit', 'afterId', 'fields', ...objectArgs, ...(find ? ['search'] : []),
      ...(related ? [parentIdArg, 'topic', 'status', 'severity', 'dueFrom', 'dueThrough'] : [])]);
    const limit = args.limit === undefined ? 10 : args.limit;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 25) return fail();
    const afterId = args.afterId === undefined ? undefined : string(args.afterId);
    if (afterId !== undefined && !id.test(afterId)) return fail();
    const request: RecordRequest = { ...common, kind: 'list', limit, afterId };
    if (find) request.search = filterText(args.search);
    if (topic) {
      const parentId = string(args[parentIdArg]);
      if (!id.test(parentId)) return fail();
      const dueFrom = optionalDate(args.dueFrom);
      const dueThrough = optionalDate(args.dueThrough);
      if ((dueFrom || dueThrough) && !topic.dueDateField) return fail();
      if (dueFrom && dueThrough && dueFrom > dueThrough) return fail();
      const status = args.status === undefined ? undefined : filterText(args.status);
      const severity = args.severity === undefined ? undefined : filterText(args.severity);
      if ((status && !topic.statusField) || (severity && !topic.severityField)) return fail();
      request.related = { scope, topic: string(args.topic), parentId, status, severity, dueFrom, dueThrough };
    }
    return request;
  }
  const idArg = resultType === 'record' ? 'recordId' : parentIdArg;
  keys(args, [idArg, 'fields', ...objectArgs]);
  const recordId = string(args[idArg]);
  if (!id.test(recordId)) return fail();
  return { ...common, kind: 'detail', recordId };
}

const sameId = (actual: unknown, expected: string) =>
  typeof actual === 'string' && id.test(actual) && actual.slice(0, 15) === expected.slice(0, 15);

function soqlLiteral(value: string, like = false): string {
  const escaped = value.replace(like ? /[\\'%_]/g : /[\\']/g, char => `\\${char}`);
  return like ? `'%${escaped}%'` : `'${escaped}'`;
}

function datePredicate(field: string, type: unknown, from?: string, through?: string): string[] {
  if (type !== 'date' && type !== 'datetime') return fail();
  const filters: string[] = [];
  if (from) filters.push(`${field} >= ${type === 'date' ? from : `${from}T00:00:00Z`}`);
  if (through && type === 'date') filters.push(`${field} <= ${through}`);
  if (through && type === 'datetime') {
    const next = new Date(`${through}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    filters.push(`${field} < ${next.toISOString().slice(0, 10)}T00:00:00Z`);
  }
  return filters;
}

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
export async function read(policy: Policy, request: RecordRequest, accessToken: string, fetcher: typeof fetch = fetch): Promise<unknown> {
  const objectApiName = policy.allowedObjects.get(request.objectApiName.toLowerCase()) ?? fail();
  const related = request.kind === 'list' ? request.related : undefined;
  const parentObject = related?.scope === 'site' ? SITE_OBJECT : PROJECT_OBJECT;
  const topic = related ? (related.scope === 'site' ? policy.siteTopics : policy.topics).get(related.topic) ?? fail() : undefined;
  if (topic && (topic.objectApiName !== objectApiName || !policy.allowedObjects.has(parentObject.toLowerCase()))) return fail();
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
  if (related) {
    const parent = await query(`SELECT Id FROM ${parentObject} WHERE Id = '${related.parentId}' LIMIT 1`);
    if (parent.done !== true || !Array.isArray(parent.records) || parent.records.length !== 1 ||
        !sameId(object(parent.records[0]).Id, related.parentId)) return fail();
  }
  // Resolve requested names against this user's describe. Keep the schema
  // internal and execute the record query with the same Salesforce token.
  const describe = await get(`${base}/sobjects/${objectApiName}/describe`);
  const resolvedName = string(describe.name);
  if (!fieldName.test(resolvedName) || resolvedName.toLowerCase() !== objectApiName.toLowerCase() ||
      describe.queryable !== true || !Array.isArray(describe.fields)) return fail();
  const available = new Map<string, JsonObject>();
  for (const value of describe.fields) {
    const entry = object(value);
    const field = string(entry.name);
    if (fieldName.test(field)) available.set(field.toLowerCase(), entry);
  }
  if (!available.has('id')) return fail();
  const includeName = available.has('name');
  const fields = new Set(request.fields.map(field => string(available.get(field)?.name)));
  const filters: string[] = [];
  let partialFields = false;
  const addVisibleField = (key: string) => {
    const field = available.get(key);
    if (field) fields.add(string(field.name));
    else partialFields = true;
  };
  if (request.kind === 'list' && request.search) {
    const patterns: string[] = [];
    if (includeName) patterns.push(`Name LIKE ${soqlLiteral(request.search, true)}`);
    const referenceField = request.resultType === 'site' ? policy.siteReferenceField : policy.referenceField;
    const reference = referenceField ? available.get(referenceField) : undefined;
    if (referenceField && reference?.filterable === true && ['string', 'id'].includes(String(reference.type))) {
      patterns.push(`${string(reference.name)} = ${soqlLiteral(request.search)}`);
      addVisibleField(referenceField);
    } else if (referenceField) partialFields = true;
    if (!patterns.length) return fail();
    filters.push(`(${patterns.join(' OR ')})`);
  }
  if (related && topic) {
    const link = available.get(topic.parentField);
    if (!link || link.filterable !== true || link.type !== 'reference' ||
        !Array.isArray(link.referenceTo) || link.referenceTo.length !== 1 ||
        String(link.referenceTo[0]).toLowerCase() !== parentObject.toLowerCase()) return fail();
    filters.push(`${string(link.name)} = '${related.parentId}'`);
    for (const [value, key] of [[related.status, topic.statusField], [related.severity, topic.severityField]]) {
      if (value === undefined) continue;
      const field = key ? available.get(key) : undefined;
      if (!field || field.filterable !== true || !['string', 'picklist'].includes(String(field.type))) return fail();
      filters.push(`${string(field.name)} = ${soqlLiteral(value)}`);
    }
    if (related.dueFrom || related.dueThrough) {
      const field = topic.dueDateField ? available.get(topic.dueDateField) : undefined;
      if (!field || field.filterable !== true) return fail();
      filters.push(...datePredicate(string(field.name), field.type, related.dueFrom, related.dueThrough));
    }
    for (const key of topic.fields) addVisibleField(key);
  }
  const extra = [...fields].filter(field => !['id', 'name'].includes(field.toLowerCase()));
  const projection = `SELECT ${['Id', ...(includeName ? ['Name'] : []), ...extra].join(', ')} FROM ${resolvedName}`;
  const resultKey = request.resultType;
  if (request.kind === 'detail') {
    const result = await query(`${projection} WHERE Id = '${request.recordId}' LIMIT 1`);
    if (result.done !== true || !Array.isArray(result.records) || result.records.length > 1) return fail();
    if (result.records.length === 0) return { [resultKey]: null };
    const project = projectRecord(result.records[0], extra, includeName);
    if (!sameId(project.id, request.recordId)) return fail();
    return { [resultKey]: resultKey === 'site' ? { ...project, url: `${policy.origin}/lightning/r/${resolvedName}/${project.id}/view` } : project };
  }

  if (request.afterId) filters.push(`Id > '${request.afterId}'`);
  const filter = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
  const result = await query(`${projection}${filter} ORDER BY Id LIMIT ${request.limit + 1}`);
  if (result.done !== true || !Array.isArray(result.records) || result.records.length > request.limit + 1) return fail();
  const projects = result.records.slice(0, request.limit).map(record => {
    const item = projectRecord(record, extra, includeName);
    if (!related && !request.search) return item;
    return { ...item, url: `${policy.origin}/lightning/r/${resolvedName}/${item.id}/view` };
  });
  const nextAfterId = result.records.length > request.limit ? projects[projects.length - 1].id : null;
  return { [`${resultKey}s`]: projects, nextAfterId,
    ...(partialFields ? { partialFields: true } : {}) };
}

function projectRecord(value: unknown, fields: string[], includeName: boolean) {
  const row = object(value);
  const recordId = string(row.Id);
  if (!id.test(recordId)) return fail();
  const summary = includeName ? { id: recordId, name: string(row.Name) } : { id: recordId };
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
