import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveReadOnly, loadAdminReadOnly, toolAllowed } from '../dist/security/adminReadOnly.js';
import { loadPolicy, validateRequest, read, resultText, tools } from '../dist/security/readOnly.js';

const origin = 'https://example--test.sandbox.my.salesforce.com';
const orgId = '00D000000000001';
const userId = '005000000000001';
const projectId = 'a01000000000001';
const secondId = 'a01000000000002';
const env = {
  SITETRACKER_MODE: 'sandbox-read-only',
  SALESFORCE_CONNECTION_TYPE: 'Access_Token',
  SALESFORCE_INSTANCE_URL: origin,
  SITETRACKER_ORG_ID: orgId,
  SITETRACKER_USER_ID: userId,
  SALESFORCE_API_VERSION: '62.0',
};
const csv = 'sitetracker__Project__c, sitetracker__Site__c';
const policy = loadPolicy(env, csv);
const validate = (name, args) => validateRequest(name, args, policy);
const list = args => validate('sitetracker_list_projects', args);
const detail = () => validate('sitetracker_get_project', { projectId });

test('the IT write lock defaults to true even for an approved user', () => {
  for (const content of [undefined, '', 'true', 'False', '0', 'bad setting', 'false\ntrue']) {
    const readOnly = effectiveReadOnly(content, `${orgId},${userId}`, policy);
    assert.equal(readOnly, true);
    assert.equal(toolAllowed(readOnly, 'read'), true);
    assert.equal(toolAllowed(readOnly, 'write'), false);
  }
  assert.ok(tools.every(tool => tool.access === 'read'));
});

test('switching off read-only requires a valid IT approval for this exact organisation and user', () => {
  const otherOrg = '00D000000000002';
  const otherUser = '005000000000002';
  const approved = `${orgId},${userId}`;
  for (const approvals of [undefined, '', `${orgId},${otherUser}`, `${otherOrg},${userId}`,
    `${orgId},${otherUser}\n${otherOrg},${userId}`, `${approved}\nmalformed`, `${approved},true`]) {
    assert.equal(toolAllowed(effectiveReadOnly('false', approvals, policy), 'write'), false);
  }
  assert.equal(toolAllowed(effectiveReadOnly('false\n', `${otherOrg},${otherUser}\r\n${approved}\r\n`, policy), 'write'), true);
});

test('a running deployment picks up IT approval and revocation without reloading the user policy', () => {
  const files = new Map();
  const readConfig = name => files.get(name);
  const mayWrite = () => toolAllowed(loadAdminReadOnly(policy, readConfig), 'write');
  assert.equal(mayWrite(), false);
  files.set('read-only', 'false');
  assert.equal(mayWrite(), false);
  files.set('write-approved-users.csv', `${orgId},${userId}`);
  assert.equal(mayWrite(), true);
  files.delete('write-approved-users.csv');
  assert.equal(mayWrite(), false);
  files.set('write-approved-users.csv', `${orgId},${userId}`);
  files.set('read-only', 'true');
  assert.equal(mayWrite(), false);
});

function fixture({
  identity = { organization_id: orgId, user_id: userId },
  sandbox = true,
  records = [{ Id: projectId, Name: 'Example', Hidden__c: 'excluded' }],
  visibleFields = ['Id', 'Name'],
  queryStatus = 200,
  objectApiName = 'sitetracker__Project__c',
  describeStatus = 200,
} = {}) {
  const calls = [];
  const fetcher = async (url, init) => {
    assert.equal(url.origin, origin);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer mock-token');
    const query = url.searchParams.get('q');
    calls.push(query ?? url.pathname);
    if (url.pathname === '/services/oauth2/userinfo') return Response.json(identity);
    if (url.pathname === `/services/data/v62.0/sobjects/${objectApiName}/describe`) {
      return Response.json({
        name: objectApiName, queryable: true,
        fields: visibleFields.map(name => ({ name })),
      }, { status: describeStatus });
    }
    assert.equal(url.pathname, '/services/data/v62.0/query');
    if (query === 'SELECT Id, IsSandbox FROM Organization LIMIT 1') {
      return Response.json({ records: [{ Id: orgId, IsSandbox: sandbox }] });
    }
    return Response.json({ records, done: true }, { status: queryStatus });
  };
  return { calls, run: request => read(policy, request, 'mock-token', fetcher) };
}

test('policy requires explicit sandbox configuration and a supplied user token mode', () => {
  for (const options of [{}, { ...env, SITETRACKER_MODE: 'production' },
    { ...env, SALESFORCE_CONNECTION_TYPE: 'OAuth_2.0_Client_Credentials' }]) {
    assert.throws(() => loadPolicy(options, csv));
  }
});

test('only record list and detail tools are exposed and dispatchable', () => {
  assert.deepEqual(tools.map(tool => tool.name), ['sitetracker_list_projects', 'sitetracker_get_project',
    'sitetracker_find_projects', 'sitetracker_list_project_items', 'sitetracker_find_sites',
    'sitetracker_get_site', 'sitetracker_list_site_items', 'sitetracker_list_records', 'sitetracker_get_record']);
  for (const name of ['salesforce_search_objects', 'salesforce_describe_object',
    'salesforce_query_records', 'salesforce_dml_records', 'salesforce_read_apex',
    'sitetracker_set_read_only']) {
    assert.throws(() => validate(name, {}));
  }
  for (const args of [{ limit: 26 }, { limit: 1.5 }, { afterId: 'invalid' },
    { fields: ['Owner.Email'] }, { fields: ['Id, Name'] }, { fields: ['FIELDS(ALL)'] },
    { fields: Array(21).fill('Name') }, { objectName: 'User' }, { userId }, { readOnly: false }]) {
    assert.throws(() => list(args));
  }
  assert.throws(() => validate('sitetracker_get_project', { projectId, fields: ['Owner.Email'] }));
});

test('list uses a fixed projection, a bounded page and a continuation value', async () => {
  const { calls, run } = fixture({ records: [
    { Id: projectId, Name: 'First', Hidden__c: 'excluded' },
    { Id: secondId, Name: 'Second' },
  ] });
  assert.deepEqual(await run(list({ limit: 1 })), {
    projects: [{ id: projectId, name: 'First' }], nextAfterId: projectId,
  });
  assert.equal(calls[3], 'SELECT Id, Name FROM sitetracker__Project__c ORDER BY Id LIMIT 2');
  const next = fixture({ records: [{ Id: secondId, Name: 'Second' }] });
  assert.equal((await next.run(list({ afterId: projectId }))).nextAfterId, null);
  assert.equal(next.calls[3], `SELECT Id, Name FROM sitetracker__Project__c WHERE Id > '${projectId}' ORDER BY Id LIMIT 11`);
});

test('detail does not distinguish an absent record from an invisible one', async () => {
  const { calls, run } = fixture({ records: [] });
  assert.deepEqual(await run(detail()), { project: null });
  assert.equal(calls[3], `SELECT Id, Name FROM sitetracker__Project__c WHERE Id = '${projectId}' LIMIT 1`);
  await assert.rejects(fixture({ records: [{ Id: secondId, Name: 'Wrong project' }] }).run(detail()));
  assert.deepEqual(await fixture().run(detail()), { project: { id: projectId, name: 'Example' } });
});

test('list and detail project only the fields requested and visible to the Salesforce user', async () => {
  const { calls, run } = fixture({
    visibleFields: ['Id', 'Name', 'Status__c', 'Other__c'],
    records: [{ Id: projectId, Name: 'Example', Status__c: null, Other__c: 'excluded' }],
  });
  const expected = { id: projectId, name: 'Example', fields: { Status__c: null } };
  assert.deepEqual(await run(list({ fields: ['status__c', 'Status__c', 'Id'] })), {
    projects: [expected], nextAfterId: null,
  });
  assert.equal(calls[3], 'SELECT Id, Name, Status__c FROM sitetracker__Project__c ORDER BY Id LIMIT 11');
  const request = validate('sitetracker_get_project', { projectId, fields: ['Status__c'] });
  assert.deepEqual(await run(request), { project: expected });
  assert.equal(calls[7], `SELECT Id, Name, Status__c FROM sitetracker__Project__c WHERE Id = '${projectId}' LIMIT 1`);
});

test('a hidden or unknown field is denied before fetching Project rows', async () => {
  const { calls, run } = fixture();
  await assert.rejects(run(list({ fields: ['Hidden__c'] })));
  assert.equal(calls.length, 3);
  assert.match(calls[2], /\/describe$/);
});

test('a Salesforce query denial or missing projected field fails closed', async () => {
  const request = list({ fields: ['Status__c'] });
  await assert.rejects(fixture({ visibleFields: ['Id', 'Name', 'Status__c'], queryStatus: 403 }).run(request));
  await assert.rejects(fixture({ visibleFields: ['Id', 'Name', 'Status__c'] }).run(request));
});

test('wrong org or user blocks queries before fetching any records', async () => {
  for (const identity of [{ organization_id: '00D000000000002', user_id: userId },
    { organization_id: orgId, user_id: '005000000000002' }]) {
    const { calls, run } = fixture({ identity });
    await assert.rejects(run(list()));
    assert.equal(calls.length, 1);
  }
});

test('non-sandbox classification blocks Project queries', async () => {
  const { calls, run } = fixture({ sandbox: false });
  await assert.rejects(run(list()));
  assert.equal(calls.length, 2);
});

test('oversized output is rejected instead of emitting a partial payload', () => {
  assert.throws(() => resultText({ value: 'x'.repeat(65536) }));
});

test('CSV requires valid object names and leaves no implicit grants', () => {
  for (const config of [undefined, '', 'Account,,Contact', 'Account, Contact.Name', 'Account; Contact']) {
    assert.throws(() => loadPolicy(env, config));
  }
  const sitesOnly = loadPolicy(env, 'sitetracker__Site__c');
  assert.throws(() => validateRequest('sitetracker_list_projects', {}, sitesOnly));
  assert.throws(() => validate('sitetracker_list_records', { objectApiName: 'Account' }));
  assert.throws(() => validate('sitetracker_get_record', { objectApiName: 'Account', recordId: projectId }));
});

test('an approved object still requires the current user to have Salesforce access', async () => {
  const objectApiName = 'sitetracker__Site__c';
  const request = validate('sitetracker_list_records', { objectApiName });
  const denied = fixture({ objectApiName, describeStatus: 403 });
  await assert.rejects(denied.run(request));
  assert.equal(denied.calls.length, 3);
  const granted = fixture({ objectApiName, visibleFields: ['Id'] });
  assert.deepEqual(await granted.run(request), {
    records: [{ id: projectId }], nextAfterId: null,
  });
  assert.equal(granted.calls[3], 'SELECT Id FROM sitetracker__Site__c ORDER BY Id LIMIT 11');
  const detailRequest = validate('sitetracker_get_record', { objectApiName, recordId: projectId });
  assert.deepEqual(await granted.run(detailRequest), { record: { id: projectId } });
});
