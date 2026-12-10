import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';

const directory = '/etc/sitetracker-mcp';

/** Only an explicit false from protected IT configuration can disable the write lock. */
export function readOnlyFromValue(value: string): boolean {
  return value.trim() !== 'false';
}

export function loadAdminReadOnly(): boolean {
  return readOnlyFromValue(loadAdminConfig('read-only', 15) ?? '');
}

export function loadAdminConfig(name: 'read-only' | 'allowed-objects.csv' | 'project-questions.json', maxBytes: number): string | undefined {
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
