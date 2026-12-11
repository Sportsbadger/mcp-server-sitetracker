#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'node:crypto';
import { loadAdminConfig, loadAdminReadOnly, toolAllowed } from './security/adminReadOnly.js';
import { loadPolicy, read, resultText, tools, validateRequest, type Policy } from './security/readOnly.js';

// Runtime credentials and policy are provided by the operator, not the MCP client.
// No dotenv loading: a stray local .env must not choose the organisation.
let policy: Policy | undefined;
const accessToken = process.env.SALESFORCE_ACCESS_TOKEN ?? '';
try {
  if (!accessToken || /\s/.test(accessToken)) throw new Error();
  policy = loadPolicy(process.env, loadAdminConfig('allowed-objects.csv', 16 * 1024),
    loadAdminConfig('project-questions.json', 16 * 1024));
} catch {
  console.error('Sitetracker MCP: configuration invalid; no tools enabled.');
}

const server = new Server({ name: 'sitetracker-mcp-read-only', version: '0.2.0' }, { capabilities: { tools: { listChanged: true } } });
let active = false;
const denied = () => ({ content: [{ type: 'text' as const, text: 'Request denied or unavailable.' }], isError: true });

const configuredPolicy = policy;
const configuredTools = configuredPolicy ? tools.filter(tool =>
  (!tool.requiredObject || configuredPolicy.allowedObjects.has(tool.requiredObject.toLowerCase())) &&
  (!tool.requiresTopics || (tool.requiresTopics === 'site' ? configuredPolicy.siteTopics : configuredPolicy.topics).size > 0)
) : [];
const advertisedTools = configuredTools.map(({ access, requiredObject, requiresTopics, ...descriptor }) => {
  if (!requiresTopics || !configuredPolicy) return descriptor;
  const topics = requiresTopics === 'site' ? configuredPolicy.siteTopics : configuredPolicy.topics;
  return {
    ...descriptor,
    inputSchema: {
      ...descriptor.inputSchema,
      properties: { ...descriptor.inputSchema.properties, topic: { type: 'string', enum: [...topics.keys()] } },
    },
  };
});
const toolAccess = new Map(configuredTools.map(tool => [tool.name, tool.access]));
const hasWriteTools = configuredTools.some(tool => !toolAllowed(true, tool.access));
const currentReadOnly = () => !configuredPolicy || loadAdminReadOnly(configuredPolicy);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const readOnly = !hasWriteTools || currentReadOnly();
  return { tools: advertisedTools.filter((_, index) => toolAllowed(readOnly, configuredTools[index].access)) };
});
server.setRequestHandler(CallToolRequestSchema, async request => {
  const started = Date.now();
  const correlationId = randomUUID();
  const toolName = tools.some(t => t.name === request.params.name) ? request.params.name : 'unknown';
  let acquired = false;
  let outcome = 'denied';
  try {
    const access = toolAccess.get(request.params.name);
    if (!policy || active || !access) return denied();
    // A client's cached tool list is never an authorisation decision.
    if (!toolAllowed(true, access) && !toolAllowed(currentReadOnly(), access)) return denied();
    const validated = validateRequest(request.params.name, request.params.arguments, policy);
    active = acquired = true;
    const value = await read(policy, validated, accessToken);
    const text = resultText(value);
    outcome = 'allowed';
    return { content: [{ type: 'text' as const, text }], isError: false };
  } catch {
    return denied();
  } finally {
    if (acquired) active = false;
    console.error(JSON.stringify({ correlationId, toolName, outcome, timestamp: new Date().toISOString(), durationMs: Date.now() - started }));
  }
});

server.connect(new StdioServerTransport()).then(() => {
  if (!hasWriteTools) return;
  let previous = currentReadOnly();
  const watch = setInterval(() => {
    const current = currentReadOnly();
    if (current === previous) return;
    previous = current;
    void server.sendToolListChanged().catch(() => {
      // Dispatch independently enforces the current policy even if notification fails.
    });
  }, 5_000).unref();
  server.onclose = () => clearInterval(watch);
}).catch(() => {
  console.error('Sitetracker MCP: server startup failed.');
  process.exitCode = 1;
});
