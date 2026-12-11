import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';

const directory = '/etc/sitetracker-mcp';
type Identity = { orgId: string; userId: string };
type AdminFile = 'read-only' | 'allowed-objects.csv' | 'project-questions.json' | 'write-approved-users.csv';
const orgIdPattern = /^00D[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/;
const userIdPattern = /^005[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/;

/** Both IT's explicit switch and approval for the configured identity are required. */
export function effectiveReadOnly(value: string | undefined, approvals: string | undefined, expected: Identity): boolean {
  if (value?.trim() !== 'false' || !approvals?.trim()) return true;
  let approved = false;
  for (const line of approvals.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [orgId, userId, ...extra] = line.split(',').map(cell => cell.trim());
    if (extra.length || !orgId || !userId || !orgIdPattern.test(orgId) || !userIdPattern.test(userId)) {
      return true;
    }
    if (orgId === expected.orgId && userId === expected.userId) approved = true;
  }
  return !approved;
}

export function loadAdminReadOnly(expected: Identity, readConfig = loadAdminConfig): boolean {
  const value = readConfig('read-only', 15);
  if (value?.trim() !== 'false') return true;
  return effectiveReadOnly(value, readConfig('write-approved-users.csv', 16 * 1024), expected);
}

export function loadAdminConfig(name: AdminFile, maxBytes: number): string | undefined {
  try {
    const parent = lstatSync(directory);
    if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022) !== 0) return;

    const fd = openSync(`${directory}/${name}`, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd);
      if (!file.isFile() || file.uid !== 0 || (file.mode & 0o022) !== 0 || file.size > maxBytes) return;
      const buffer = Buffer.alloc(maxBytes + 1);
      const bytes = readSync(fd, buffer, 0, buffer.length, null);
      if (bytes === buffer.length || bytes !== file.size) return;
      return buffer.toString('utf8', 0, bytes);
    } finally {
      closeSync(fd);
    }
  } catch {
    return;
  }
}

export function toolAllowed(readOnly: boolean, access: 'read' | 'write'): boolean {
  return access === 'read' || (access === 'write' && !readOnly);
}
