#!/usr/bin/env node

import {createHmac} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const defaultMapping = fileURLToPath(new URL('./attributions.json', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
// Ghost trims titles on every save, so a stored title with stray whitespace comes back trimmed after its first edit.
const sameTitle = (a, b) => String(a).trim() === String(b).trim();

function options(argv) {
  const result = {apply: false, file: defaultMapping, only: [], rollback: null};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') result.apply = true;
    else if (['--file', '--only', '--rollback'].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      if (arg === '--file') result.file = value;
      if (arg === '--only') result.only.push(value);
      if (arg === '--rollback') {
        if (result.rollback) throw new Error('Specify --rollback only once');
        result.rollback = value;
      }
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (result.rollback && result.only.length) throw new Error('--only cannot be used with --rollback');
  return result;
}

function credentials() {
  const url = process.env.GHOST_ADMIN_API_URL;
  const key = process.env.GHOST_ADMIN_API_KEY;
  if (!url) throw new Error('Set GHOST_ADMIN_API_URL to the Ghost site URL');
  if (!key) throw new Error('Set GHOST_ADMIN_API_KEY to the temporary integration key (id:hex-secret)');
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('GHOST_ADMIN_API_URL is not a valid URL'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error('GHOST_ADMIN_API_URL must be an http(s) URL without credentials, query, or fragment');
  }
  const match = /^([0-9a-fA-F]+):([0-9a-fA-F]+)$/.exec(key);
  if (!match || match[2].length % 2 !== 0) {
    throw new Error('GHOST_ADMIN_API_KEY must have the form id:hex-secret (with an even-length hex secret)');
  }
  return {base: parsed.toString().replace(/\/$/, '') + '/ghost/api/admin/', id: match[1], secret: match[2]};
}

function token({id, secret}) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (object) => Buffer.from(JSON.stringify(object)).toString('base64url');
  const data = `${encode({alg: 'HS256', typ: 'JWT', kid: id})}.${encode({iat: now, exp: now + 300, aud: '/admin/'})}`;
  return `${data}.${createHmac('sha256', Buffer.from(secret, 'hex')).update(data).digest('base64url')}`;
}

class ApiError extends Error {
  constructor(status, body) {
    const details = body?.errors?.map(({message, context}) => [message, context].filter(Boolean).join(' — ')).join('; ');
    super(`HTTP ${status}${details ? `: ${details}` : ''}; body: ${JSON.stringify(body)}`);
    this.status = status;
  }
}

function retryDelay(header) {
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return 5000;
}

class GhostApi {
  constructor(config) { this.config = config; }

  async request(method, path, body) {
    for (let attempt = 0; attempt <= 3; attempt++) {
      let response;
      try {
        response = await fetch(this.config.base + path, {
          method,
          headers: {
            Authorization: `Ghost ${token(this.config)}`,
            'Accept-Version': 'v6.0',
            ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
          },
          ...(body === undefined ? {} : {body: JSON.stringify(body)}),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        throw new Error(`Cannot connect to Ghost Admin API at ${this.config.base}: ${error.message}`);
      }
      const raw = await response.text();
      let data;
      try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
      if (response.status === 429 && attempt < 3) {
        const delay = retryDelay(response.headers.get('Retry-After'));
        console.error(`HTTP 429; retrying in ${Math.ceil(delay / 1000)}s (${attempt + 1}/3)`);
        await sleep(delay);
        continue;
      }
      if (!response.ok) throw new ApiError(response.status, data);
      return data;
    }
  }

  async user(slug) {
    const data = await this.request('GET', `users/slug/${encodeURIComponent(slug)}/`);
    const user = data?.users?.[0];
    if (!user?.id || user.slug !== slug) throw new Error(`Unexpected user response for ${slug}: ${JSON.stringify(data)}`);
    return user;
  }

  async postBySlug(slug) {
    const data = await this.request('GET', `posts/slug/${encodeURIComponent(slug)}/?include=authors`);
    return data?.posts?.[0] ?? null;
  }

  async postById(id) {
    const data = await this.request('GET', `posts/${encodeURIComponent(id)}/?include=authors`);
    return data?.posts?.[0] ?? null;
  }

  async setAuthors(post, ids) {
    if (!post?.updated_at) throw new Error(`Post ${post?.slug ?? post?.id} has no updated_at value`);
    // Author-only edits can leave updated_at unchanged while a batch is running.
    const current = await this.postById(post.id);
    if (!current || !same(current.authors.map(({id}) => id), post.authors.map(({id}) => id))) {
      throw new Error(`Authors changed since preflight for ${post.slug}. Review the post and rerun.`);
    }
    await this.request('PUT', `posts/${encodeURIComponent(post.id)}/`, {
      posts: [{authors: ids.map((id) => ({id})), updated_at: post.updated_at}],
    });
    const verified = await this.postById(post.id);
    const actual = verified?.authors?.map((author) => author.id) ?? [];
    if (!same(actual, ids)) {
      throw new Error(`Verification failed for ${post.slug}: expected author ids [${ids.join(', ')}], found [${actual.join(', ')}]`);
    }
  }
}

function validateSlugs(values, label) {
  if (!Array.isArray(values) || !values.length || values.some((x) => typeof x !== 'string' || !x)) {
    throw new Error(`${label} must be a non-empty array of slugs`);
  }
  if (new Set(values).size !== values.length) throw new Error(`${label} contains duplicates`);
}

async function mapping(file, only) {
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(data.posts)) throw new Error('Mapping needs a posts array');
  const seen = new Set();
  for (const entry of data.posts) {
    if (typeof entry.slug !== 'string' || !entry.slug || seen.has(entry.slug)) throw new Error(`Missing or duplicate post slug: ${entry.slug}`);
    seen.add(entry.slug);
    if (typeof entry.title !== 'string' || !entry.title || !Number.isFinite(Date.parse(entry.published_at))) {
      throw new Error(`Invalid title or published_at for ${entry.slug}`);
    }
    validateSlugs(entry.authors, `${entry.slug} authors`);
    validateSlugs(entry.expected_current_authors, `${entry.slug} expected_current_authors`);
  }
  const unknown = only.filter((slug) => !seen.has(slug));
  if (unknown.length) throw new Error(`--only slug(s) absent from mapping: ${[...new Set(unknown)].join(', ')}`);
  return only.length ? data.posts.filter((entry) => only.includes(entry.slug)) : data.posts;
}

async function resolveUsers(api, entries) {
  const slugs = [...new Set(entries.flatMap((entry) => [...entry.authors, ...entry.expected_current_authors]))];
  const users = new Map();
  const missing = [];
  for (const slug of slugs) {
    try { users.set(slug, await api.user(slug)); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) missing.push({slug, error: error.message});
      else throw error;
    }
  }
  if (missing.length) {
    console.error('Missing Ghost users (including API error bodies):');
    for (const item of missing) console.error(`  ${item.slug}: ${item.error}`);
    throw new Error('Preflight failed. Import new-authors.json, verify its users, then rerun. No posts were written.');
  }
  return users;
}

function printTable(rows, actions) {
  const columns = [
    ['action', 'ACTION'], ['slug', 'SLUG'], ['change', 'CURRENT → TARGET'], ['reason', 'REASON'],
  ];
  const widths = columns.map(([key, heading]) => Math.max(heading.length, ...rows.map((row) => String(row[key] ?? '').length)));
  const line = (row) => columns.map(([key], i) => String(row[key] ?? '').padEnd(widths[i])).join('  ');
  console.log(columns.map(([, heading]) => heading).map((heading, i) => heading.padEnd(widths[i])).join('  '));
  console.log(widths.map((width) => '-'.repeat(width)).join('  '));
  for (const row of rows) console.log(line(row));
  console.log(actions.map((action) => `${action}: ${rows.filter((row) => row.action === action).length}`).join(' | '));
}

function second(value) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

async function planChanges(api, entries, users) {
  const rows = [];
  const updates = [];
  for (const entry of entries) {
    let post;
    try { post = await api.postBySlug(entry.slug); }
    catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      rows.push({action: 'SKIP', slug: entry.slug, change: `— → ${entry.authors.join(', ')}`, reason: `post not found; ${error.message}`});
      continue;
    }
    const current = post?.authors?.map((author) => author.slug) ?? [];
    const change = `${current.join(', ') || '—'} → ${entry.authors.join(', ')}`;
    let reason = '';
    if (!post) reason = 'post not found';
    else if (post.status !== 'published') reason = `not published (${post.status})`;
    else if (!sameTitle(post.title, entry.title)) reason = `title differs: ${post.title}`;
    else if (second(post.published_at) !== second(entry.published_at)) reason = `published_at differs: ${post.published_at}`;
    else if (same(current, entry.authors)) {
      rows.push({action: 'ALREADY', slug: entry.slug, change, reason: 'authors already match'});
      continue;
    } else if (!same(current, entry.expected_current_authors)) reason = 'current authors differ from expected_current_authors';
    if (reason) rows.push({action: 'SKIP', slug: entry.slug, change, reason});
    else {
      rows.push({action: 'UPDATE', slug: entry.slug, change, reason: ''});
      updates.push({post, entry, targetIds: entry.authors.map((slug) => users.get(slug).id)});
    }
  }
  return {rows, updates};
}

function backupName() {
  return `attribution-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
}

async function saveBackup(updates) {
  const file = join(process.cwd(), backupName());
  const data = {
    created_at: new Date().toISOString(),
    posts: updates.map(({post, targetIds}) => ({
      id: post.id, slug: post.slug, title: post.title,
      original_authors: post.authors.map(({id, slug, name}) => ({id, slug, name})),
      target_author_ids: targetIds,
    })),
  };
  await writeFile(file, JSON.stringify(data, null, 2) + '\n', {flag: 'wx', mode: 0o600});
  return file;
}

let lastWrite = 0;
async function pacedWrite(api, post, ids) {
  await sleep(Math.max(0, 300 - (Date.now() - lastWrite)));
  lastWrite = Date.now();
  await api.setAuthors(post, ids);
}

function rollbackCommand(file) {
  return `node reattribute.mjs --rollback ${JSON.stringify(file)} --apply`;
}

async function applyChanges(api, updates) {
  if (!updates.length) return;
  const file = await saveBackup(updates);
  console.log(`Backup saved before edits: ${file}`);
  const succeeded = [];
  for (const {post, targetIds} of updates) {
    try {
      await pacedWrite(api, post, targetIds);
      succeeded.push(post.slug);
      console.log(`Updated and verified: ${post.slug}`);
    } catch (error) {
      console.error(`Stopped at ${post.slug}: ${error.message}`);
      console.error(`Succeeded (${succeeded.length}): ${succeeded.join(', ') || 'none'}`);
      console.error(`Rollback command: ${rollbackCommand(file)}`);
      throw new Error('Apply stopped after an API or verification error; no further posts were written.');
    }
  }
  console.log(`Updated and verified ${succeeded.length} posts. Keep the backup: ${file}`);
}

async function loadBackup(file) {
  const data = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(data.posts)) throw new Error('Backup needs a posts array');
  const seen = new Set();
  for (const post of data.posts) {
    if (!post.id || !post.slug || !post.title || seen.has(post.id)) throw new Error(`Invalid or duplicate backup post: ${post.id}`);
    seen.add(post.id);
    if (!Array.isArray(post.original_authors) || !post.original_authors.length || post.original_authors.some((author) => !author.id || !author.slug || !author.name)) {
      throw new Error(`Invalid original authors for ${post.slug}`);
    }
    if (!Array.isArray(post.target_author_ids) || !post.target_author_ids.length || post.target_author_ids.some((id) => typeof id !== 'string' || !id)) {
      throw new Error(`Invalid target author ids for ${post.slug}`);
    }
  }
  return data.posts;
}

async function rollback(api, file, apply) {
  const backedUp = await loadBackup(file);
  const rows = [];
  const restores = [];
  for (const saved of backedUp) {
    let post;
    try { post = await api.postById(saved.id); }
    catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      rows.push({action: 'SKIP', slug: saved.slug, change: '—', reason: `post not found; ${error.message}`});
      continue;
    }
    const currentIds = post?.authors?.map((author) => author.id) ?? [];
    const change = `${post?.authors?.map((author) => author.slug).join(', ') || '—'} → ${saved.original_authors.map((author) => author.slug).join(', ')}`;
    let reason = '';
    if (!post) reason = 'post not found';
    else if (post.slug !== saved.slug || !sameTitle(post.title, saved.title)) reason = 'post identity differs from backup';
    else if (!same(currentIds, saved.target_author_ids)) reason = 'WARNING: current authors differ from backup target (someone changed it, or it was restored)';
    if (reason) rows.push({action: 'SKIP', slug: saved.slug, change, reason});
    else {
      rows.push({action: 'RESTORE', slug: saved.slug, change, reason: ''});
      restores.push({post, originalIds: saved.original_authors.map((author) => author.id)});
    }
  }
  printTable(rows, ['RESTORE', 'SKIP']);
  if (!apply) { console.log('Dry run: no posts were written.'); return; }
  const succeeded = [];
  for (const {post, originalIds} of restores) {
    try {
      await pacedWrite(api, post, originalIds);
      succeeded.push(post.slug);
      console.log(`Restored and verified: ${post.slug}`);
    } catch (error) {
      console.error(`Rollback stopped at ${post.slug}: ${error.message}`);
      console.error(`Succeeded (${succeeded.length}): ${succeeded.join(', ') || 'none'}`);
      console.error(`Resume command: ${rollbackCommand(file)}`);
      throw new Error('Rollback stopped after an API or verification error; no further posts were written.');
    }
  }
  console.log(`Restored and verified ${succeeded.length} posts; skipped ${rows.length - restores.length}.`);
}

async function main() {
  const args = options(process.argv.slice(2));
  const config = credentials();
  const api = new GhostApi(config);
  console.log(`Ghost Admin API: ${config.base} (${args.apply ? 'APPLY: posts will be written' : 'dry run'})`);
  if (args.rollback) return rollback(api, args.rollback, args.apply);
  const entries = await mapping(args.file, args.only);
  const users = await resolveUsers(api, entries);
  const {rows, updates} = await planChanges(api, entries, users);
  printTable(rows, ['UPDATE', 'ALREADY', 'SKIP']);
  if (!args.apply) console.log('Dry run: no posts were written.');
  else await applyChanges(api, updates);
}

main().catch((error) => { console.error(`Error: ${error.message}`); process.exitCode = 1; });
