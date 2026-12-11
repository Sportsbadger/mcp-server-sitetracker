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

const server = new Server({ name: 'sitetracker-mcp-read-only', version: '0.2.0' }, { capabilities: { tools: {} } });
let active = false;
const denied = () => ({ content: [{ type: 'text' as const, text: 'Request denied or unavailable.' }], isError: true });

const configuredPolicy = policy;
const readOnly = configuredPolicy ? loadAdminReadOnly(configuredPolicy) : true;
const enabledTools = configuredPolicy ? tools.filter(tool =>
  toolAllowed(readOnly, tool.access) &&
  (!tool.requiredObject || configuredPolicy.allowedObjects.has(tool.requiredObject.toLowerCase())) &&
  (!tool.requiresTopics || (tool.requiresTopics === 'site' ? configuredPolicy.siteTopics : configuredPolicy.topics).size > 0)
) : [];
const advertisedTools = enabledTools.map(({ access, requiredObject, requiresTopics, ...descriptor }) => {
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
const enabledToolNames = new Set(enabledTools.map(tool => tool.name));

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: advertisedTools }));
server.setRequestHandler(CallToolRequestSchema, async request => {
  const started = Date.now();
  const correlationId = randomUUID();
  const toolName = tools.some(t => t.name === request.params.name) ? request.params.name : 'unknown';
  let acquired = false;
  let outcome = 'denied';
  try {
    if (!policy || active || !enabledToolNames.has(request.params.name)) return denied();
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

server.connect(new StdioServerTransport()).catch(() => {
  console.error('Sitetracker MCP: server startup failed.');
  process.exitCode = 1;
});
