import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';

const directory = '/etc/sitetracker-mcp';
const configPath = `${directory}/read-only`;

/** Only an explicit false from protected IT configuration can disable the write lock. */
export function readOnlyFromValue(value: string): boolean {
  return value.trim() !== 'false';
}

export function loadAdminReadOnly(): boolean {
  try {
    const parent = lstatSync(directory);
    if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022) !== 0) return true;

    const fd = openSync(configPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd);
      if (!file.isFile() || file.uid !== 0 || (file.mode & 0o022) !== 0) return true;
      const buffer = Buffer.alloc(16);
      const bytes = readSync(fd, buffer, 0, buffer.length, null);
      if (bytes === buffer.length || bytes !== file.size) return true;
      return readOnlyFromValue(buffer.toString('utf8', 0, bytes));
    } finally {
      closeSync(fd);
    }
  } catch {
    return true;
  }
}

export function toolAllowed(readOnly: boolean, access: 'read' | 'write'): boolean {
  return access === 'read' || (access === 'write' && !readOnly);
}
