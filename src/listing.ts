import { messages } from './messages';

export type Kind = 'parent' | 'dir' | 'file' | 'symlinkDir' | 'symlinkFile';

export interface Listed {
  name: string;
  kind: Kind;
}

export interface RawEntry {
  name: string;
  type: number;
}

const FileTypeDirectory = 2;
const FileTypeSymbolicLink = 64;

export function isDirKind(kind: Kind): boolean {
  return kind === 'parent' || kind === 'dir' || kind === 'symlinkDir';
}

export function isFileKind(kind: Kind): boolean {
  return kind === 'file' || kind === 'symlinkFile';
}

export function isPreviewDir(kind: Kind): boolean {
  return kind === 'dir' || kind === 'symlinkDir';
}

export function entrySuffix(kind: Kind): string {
  if (kind === 'dir') {
    return '/';
  }
  if (kind === 'symlinkDir') {
    return '/@';
  }
  if (kind === 'symlinkFile') {
    return '@';
  }
  return '';
}

export function entryLabel(entry: Listed): string {
  if (entry.kind === 'parent') {
    return '..';
  }
  return entry.name + entrySuffix(entry.kind);
}

export function formatListing(entries: Listed[]): string {
  const lines = entries.filter((entry) => entry.kind !== 'parent').map(entryLabel);
  return lines.length > 0 ? lines.join('\n') + '\n' : messages.emptyDirectory + '\n';
}

function kindFromBits(type: number): Kind {
  const symlink = (type & FileTypeSymbolicLink) !== 0;
  const dir = (type & FileTypeDirectory) !== 0;
  if (symlink && dir) {
    return 'symlinkDir';
  }
  if (dir) {
    return 'dir';
  }
  if (symlink) {
    return 'symlinkFile';
  }
  return 'file';
}

export function sameListing(a: Listed[], b: Listed[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].name !== b[i].name || a[i].kind !== b[i].kind) {
      return false;
    }
  }
  return true;
}

export function entriesFromRaw(
  raw: readonly (readonly [string, number])[],
  options: { showHidden: boolean; includeParent: boolean },
): Listed[] {
  const entries: RawEntry[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    entries.push({ name: item[0], type: item[1] });
  }
  return buildEntries(entries, options);
}

export function buildEntries(
  raw: RawEntry[],
  options: { showHidden: boolean; includeParent: boolean },
): Listed[] {
  const dirs: Listed[] = [];
  const files: Listed[] = [];
  for (const entry of raw) {
    if (!entry.name || entry.name === '.' || entry.name === '..') {
      continue;
    }
    if (!options.showHidden && entry.name.startsWith('.')) {
      continue;
    }
    const kind = kindFromBits(entry.type);
    const listed = { name: entry.name, kind };
    if (isDirKind(kind)) {
      dirs.push(listed);
    } else {
      files.push(listed);
    }
  }
  const compare = (a: Listed, b: Listed) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  dirs.sort(compare);
  files.sort(compare);
  const entries = dirs.concat(files);
  if (options.includeParent) {
    entries.unshift({ name: '..', kind: 'parent' });
  }
  return entries;
}

export function indexForName(entries: Listed[], name: string | undefined): number {
  if (entries.length === 0) {
    return 0;
  }
  if (name) {
    const found = entries.findIndex((entry) => entry.name === name);
    if (found >= 0) {
      return found;
    }
  }
  const firstChild = entries.findIndex((entry) => entry.kind !== 'parent');
  return firstChild >= 0 ? firstChild : 0;
}

export function parentPath(path: string): string | undefined {
  if (path === '/' || path === '') {
    return undefined;
  }
  if (/^\/[a-zA-Z]:\/?$/.test(path)) {
    return undefined;
  }
  const trimmed = path.replace(/\/+$/, '');
  const parent = trimmed.replace(/\/[^/]+$/, '');
  if (parent === '') {
    return '/';
  }
  if (/^\/[a-zA-Z]:$/.test(parent)) {
    return parent + '/';
  }
  return parent;
}

export function baseName(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const index = trimmed.lastIndexOf('/');
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

export function isFsRoot(path: string): boolean {
  return parentPath(path) === undefined;
}

export function followEntryName(cwdPath: string, filePath: string): string {
  const root = cwdPath.length > 1 ? cwdPath.replace(/\/+$/, '') : cwdPath;
  const full = filePath.length > 1 ? filePath.replace(/\/+$/, '') : filePath;
  const prefix = root === '/' ? '/' : root + '/';
  if (!full.startsWith(prefix)) {
    return '..';
  }
  const rest = full.slice(prefix.length);
  const slash = rest.indexOf('/');
  const name = slash < 0 ? rest : rest.slice(0, slash);
  return name || '..';
}
