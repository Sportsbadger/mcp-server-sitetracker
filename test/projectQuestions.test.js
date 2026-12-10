import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPolicy, read, validateRequest } from '../dist/security/readOnly.js';

const origin = 'https://example--test.sandbox.my.salesforce.com';
const orgId = '00D000000000001';
const userId = '005000000000001';
const projectId = 'a01000000000001';
const riskId = 'a02000000000001';
const project = 'sitetracker__Project__c';
const site = 'sitetracker__Site__c';
const siteId = 'a03000000000001';
const env = {
  SITETRACKER_MODE: 'sandbox-read-only',
  SALESFORCE_CONNECTION_TYPE: 'Access_Token',
  SALESFORCE_INSTANCE_URL: origin,
  SITETRACKER_ORG_ID: orgId,
  SITETRACKER_USER_ID: userId,
  SALESFORCE_API_VERSION: '62.0',
};
const mapping = JSON.stringify({
  referenceField: 'Reference__c',
  risk: { objectApiName: 'ExampleRisk__c', projectField: 'Project__c', fields: ['Status__c', 'Mitigation__c'],
    statusField: 'Status__c', severityField: 'Severity__c', dueDateField: 'Due__c' },
  site: { referenceField: 'SiteNumber__c', topics: {
    jobs: { objectApiName: 'ExampleJob__c', siteField: 'Site__c', fields: ['Status__c'], statusField: 'Status__c' },
  } },
});
const csv = `${project},ExampleRisk__c,${site},ExampleJob__c`;
const policy = loadPolicy(env, csv, mapping);
const related = (args = {}) => validateRequest('sitetracker_list_project_items', { projectId, topic: 'risk', ...args }, policy);

function fixture({ parentVisible = true, referenceTo = [project], topicAllowed = true, siteReferenceTo = [site] } = {}) {
  const calls = [];
  const fetcher = async (url, init) => {
    assert.equal(url.origin, origin);
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, 'Bearer mock-token');
    const query = url.searchParams.get('q');
    calls.push(query ?? url.pathname);
    if (url.pathname.endsWith('/userinfo')) return Response.json({ organization_id: orgId, user_id: userId });
    if (query === 'SELECT Id, IsSandbox FROM Organization LIMIT 1') {
      return Response.json({ records: [{ Id: orgId, IsSandbox: true }] });
    }
    if (query === `SELECT Id FROM ${project} WHERE Id = '${projectId}' LIMIT 1`) {
      return Response.json({ records: parentVisible ? [{ Id: projectId }] : [], done: true });
    }
    if (query === `SELECT Id FROM ${site} WHERE Id = '${siteId}' LIMIT 1`) {
      return Response.json({ records: parentVisible ? [{ Id: siteId }] : [], done: true });
    }
    if (url.pathname.endsWith(`/${project}/describe`)) {
      return Response.json({ name: project, queryable: true, fields: [
        { name: 'Id' }, { name: 'Name' }, { name: 'Reference__c', type: 'string', filterable: true },
      ] });
    }
    if (url.pathname.endsWith('/ExampleRisk__c/describe')) {
      if (!topicAllowed) return Response.json({}, { status: 403 });
      return Response.json({ name: 'ExampleRisk__c', queryable: true, fields: [
        { name: 'Id' }, { name: 'Name' }, { name: 'Project__c', type: 'reference', referenceTo, filterable: true },
        { name: 'Status__c', type: 'picklist', filterable: true },
        { name: 'Severity__c', type: 'picklist', filterable: true },
        { name: 'Due__c', type: 'datetime', filterable: true },
      ] });
    }
    if (url.pathname.endsWith(`/${site}/describe`)) {
      return Response.json({ name: site, queryable: true, fields: [
        { name: 'Id' }, { name: 'Name' }, { name: 'SiteNumber__c', type: 'string', filterable: true },
      ] });
    }
    if (url.pathname.endsWith('/ExampleJob__c/describe')) {
      if (!topicAllowed) return Response.json({}, { status: 403 });
      return Response.json({ name: 'ExampleJob__c', queryable: true, fields: [
        { name: 'Id' }, { name: 'Name' }, { name: 'Site__c', type: 'reference', referenceTo: siteReferenceTo, filterable: true },
        { name: 'Status__c', type: 'picklist', filterable: true },
      ] });
    }
    if (query?.includes('FROM ExampleJob__c')) {
      return Response.json({ records: [{ Id: riskId, Name: 'Site job', Status__c: 'Open' }], done: true });
    }
    if (query?.includes(`FROM ${site}`)) {
      return Response.json({ records: [{ Id: siteId, Name: 'Example site', SiteNumber__c: 'S-17' }], done: true });
    }
    if (query?.includes('FROM ExampleRisk__c')) return Response.json({
      records: [{ Id: riskId, Name: 'Example risk', Status__c: 'Open' }], done: true,
    });
    assert.ok(query?.includes(`FROM ${project}`));
    return Response.json({ records: [{ Id: projectId, Name: 'Oaks', Reference__c: 'P-42' }], done: true });
  };
  return { calls, run: request => read(policy, request, 'mock-token', fetcher) };
}

test('project search matches a literal name or configured exact reference and returns links', async () => {
  const { calls, run } = fixture();
  const request = validateRequest('sitetracker_find_projects', { search: "O'Brien 50%_" }, policy);
  const result = await run(request);
  assert.match(calls.at(-1), /Reference__c = /);
  assert.ok(calls.at(-1).includes(String.raw`Name LIKE '%O\'Brien 50\%\_%'`));
  assert.equal(result.projects[0].url, `${origin}/lightning/r/${project}/${projectId}/view`);
  assert.equal(result.nextAfterId, null);
});

test('related records require the verified Project lookup and apply status, severity and inclusive UTC dates', async () => {
  const { calls, run } = fixture();
  const result = await run(related({ status: 'Open', severity: 'High', dueFrom: '2026-12-10', dueThrough: '2026-12-24' }));
  assert.equal(calls.at(-1), `SELECT Id, Name, Status__c FROM ExampleRisk__c WHERE Project__c = '${projectId}' AND Status__c = 'Open' AND Severity__c = 'High' AND Due__c >= 2026-12-10T00:00:00Z AND Due__c < 2026-12-25T00:00:00Z ORDER BY Id LIMIT 11`);
  assert.equal(result.records[0].fields.Status__c, 'Open');
  assert.equal(result.partialFields, true);
});

test('an invisible project, inaccessible object, or unrelated lookup stops access before the related query', async () => {
  for (const options of [{ parentVisible: false }, { topicAllowed: false }, { referenceTo: ['Account'] }]) {
    const { calls, run } = fixture(options);
    await assert.rejects(run(related()));
    assert.ok(!calls.some(call => call.includes('FROM ExampleRisk__c')));
  }
});

test('only approved mappings, supported topics, typed filters and real calendar dates are accepted', () => {
  assert.throws(() => loadPolicy(env, project, mapping));
  assert.throws(() => related({ topic: 'issue' }));
  assert.throws(() => related({ dueFrom: '2026-02-30' }));
  assert.throws(() => related({ dueFrom: '2026-12-11', dueThrough: '2026-12-10' }));
  assert.throws(() => related({ objectApiName: 'Account' }));
});

test('Site search and detail use the Site object, Site reference and Site links', async () => {
  const { calls, run } = fixture();
  const found = await run(validateRequest('sitetracker_find_sites', { search: 'S-17' }, policy));
  assert.equal(calls.at(-1), `SELECT Id, Name, SiteNumber__c FROM ${site} WHERE (Name LIKE '%S-17%' OR SiteNumber__c = 'S-17') ORDER BY Id LIMIT 11`);
  const url = `${origin}/lightning/r/${site}/${siteId}/view`;
  assert.deepEqual(found.sites[0], { id: siteId, name: 'Example site', fields: { SiteNumber__c: 'S-17' }, url });
  const detail = await run(validateRequest('sitetracker_get_site', { siteId }, policy));
  assert.deepEqual(detail.site, { id: siteId, name: 'Example site', url });
});

test('Site item queries use the configured Site lookup and reject wrong or inaccessible relationships', async () => {
  const request = validateRequest('sitetracker_list_site_items', { siteId, topic: 'jobs', status: 'Open' }, policy);
  const allowed = fixture();
  assert.equal((await allowed.run(request)).records[0].fields.Status__c, 'Open');
  assert.equal(allowed.calls.at(-1), `SELECT Id, Name, Status__c FROM ExampleJob__c WHERE Site__c = '${siteId}' AND Status__c = 'Open' ORDER BY Id LIMIT 11`);
  for (const options of [{ parentVisible: false }, { topicAllowed: false }, { siteReferenceTo: [project] }]) {
    const denied = fixture(options);
    await assert.rejects(denied.run(request));
    assert.ok(!denied.calls.some(call => call.includes('FROM ExampleJob__c')));
  }
  assert.throws(() => validateRequest('sitetracker_list_site_items', { siteId, topic: 'risk' }, policy));
  const withoutSite = loadPolicy(env, `${project},ExampleRisk__c,ExampleJob__c`, mapping);
  assert.throws(() => validateRequest('sitetracker_list_site_items', { siteId, topic: 'jobs' }, withoutSite));
  assert.throws(() => loadPolicy(env, `${project},ExampleRisk__c,${site}`, mapping));
});
