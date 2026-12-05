// The live manifest preview on the home page: the `berthy.yml` of the todo app from the user guide,
// built from the parts a visitor picks. Pure, so the page renders the first state at build time and
// the browser script animates every change with the same code.
//
// Every line of the template has a stable key, and the template keeps one order. Two manifests are
// therefore two subsequences of the same list, and the difference between them is found by walking
// both by key: no text diff, and a line whose text depends on the choice (`depends_on`) is an edit,
// not a removal plus an addition.
//
// The keys and values are the ones in the berthy repository's examples/todo/. Every combination
// passes `berthy config validate` (scripts/validate-manifest-preview.mjs).

export type PartId = 'db' | 'cache' | 'public' | 'backups' | 'job' | 'alerts';
export type Part = { id: PartId; label: string; detail: string; icon: string };

export const PARTS: readonly Part[] = [
  { id: 'db', label: 'Database', detail: 'PostgreSQL, a stateful Compose app', icon: 'database' },
  { id: 'cache', label: 'Cache', detail: 'Redis, a Compose app', icon: 'zap' },
  { id: 'public', label: 'Public hostname', detail: 'Through a Cloudflare Tunnel', icon: 'globe' },
  { id: 'backups', label: 'Backups', detail: 'Volumes and agent state to S3', icon: 'hard-drive' },
  { id: 'job', label: 'Scheduled job', detail: 'A command on a cron schedule', icon: 'clock' },
  { id: 'alerts', label: 'Alerts', detail: 'Probes that report to Telegram', icon: 'bell' },
];

export const DEFAULT_PARTS: readonly PartId[] = ['db'];

export type Selection = ReadonlySet<PartId>;
export type Line = { key: string; text: string };

type Entry = { key: string; text: (s: Selection) => string | null };

const all =
  (...ids: PartId[]) =>
  (s: Selection) =>
    ids.every((id) => s.has(id));
const always = () => true;

/** Lines that appear together, under one condition. Keys are `<key>.<index>`. */
function block(key: string, when: (s: Selection) => boolean, lines: string[]): Entry[] {
  return lines.map((text, i) => ({ key: `${key}.${i}`, text: (s) => (when(s) ? text : null) }));
}

/** One line whose text, or presence, depends on the selection. */
function line(key: string, text: (s: Selection) => string | null): Entry {
  return { key, text };
}

const TEMPLATE: Entry[] = [
  ...block('top', always, [
    'project: todo',
    '',
    'registries:',
    '  ghcr.io:',
    '    username: acme',
    '    password_secret: GHCR_TOKEN',
    '',
    'apps:',
    '  # An image app: a Swarm service, started beside the old one on each deploy.',
    '  api:',
    '    kind: image',
    '    image: ghcr.io/acme/todo-api',
  ]),
  line('api.depends_on', (s) => {
    const deps = [s.has('db') && 'postgres', s.has('cache') && 'redis'].filter(Boolean);
    return deps.length ? `    depends_on: [${deps.join(', ')}]` : null;
  }),
  ...block('api.roles', always, [
    '    roles:',
    '      web:',
    '        replicas: 2',
    '        port: 8080',
    '        health:',
    '          test: ["CMD", "curl", "-f", "http://localhost:8080/health"]',
    '          interval: 15s',
    '          retries: 3',
  ]),
  ...block('api.hostnames', all('public'), ['        hostnames:', '          - todo.example.com']),
  ...block('api.env', always, ['    env:', '      plain:']),
  ...block('api.env.db', all('db'), [
    '        DB_HOST: todo-db',
    '        DB_NAME: todo',
    '        DB_USER: todo',
  ]),
  ...block('api.env.cache', all('cache'), ['        REDIS_HOST: todo-redis']),
  ...block('api.env.log', always, ['        LOG_LEVEL: info']),
  ...block('api.env.secret', (s) => s.has('db') || s.has('cache'), ['      secret:']),
  ...block('api.env.secret.db', all('db'), ['        - POSTGRES_PASSWORD']),
  ...block('api.env.secret.cache', all('cache'), ['        - REDIS_PASSWORD']),
  ...block('api.hooks', all('backups', 'db'), [
    '    hooks:',
    '      pre_deploy:',
    '        - backup: main-db',
  ]),

  ...block('postgres', all('db'), [
    '',
    '  # A stateful Compose app: only a command that names it can recreate it.',
    '  postgres:',
    '    kind: compose',
    '    file: deploy/postgres.yml',
    '    stateful: true',
    '    env:',
    '      plain:',
    '        POSTGRES_DB: todo',
    '        POSTGRES_USER: todo',
    '      secret:',
    '        - POSTGRES_PASSWORD',
  ]),

  ...block('redis', all('cache'), [
    '',
    '  # A Compose app that holds no data worth keeping.',
    '  redis:',
    '    kind: compose',
    '    file: deploy/redis.yml',
    '    env:',
    '      secret:',
    '        - REDIS_PASSWORD',
  ]),

  ...block('jobs', (s) => s.has('job') || (s.has('backups') && s.has('db')), ['', 'jobs:']),
  ...block('jobs.dump-db', all('backups', 'db'), [
    '  # Runs in the postgres container, before each backup of its dumps.',
    '  dump-db:',
    '    app: postgres',
    '    service: postgres',
    '    command: ["sh", "-c", "pg_dump -Fc -U todo todo > /backups/latest.dump"]',
  ]),
  ...block('jobs.gap', all('backups', 'db', 'job'), ['']),
  ...block('jobs.cleanup', all('job'), [
    '  # Runs in the api container every day at 02:30 UTC.',
    '  cleanup:',
    '    app: api',
    '    role: web',
    '    schedule: "30 2 * * *"',
    '    command: ["/app/bin/cleanup", "--done-older-than", "30d"]',
  ]),

  ...block('destinations', all('backups'), [
    '',
    '# Where backups and agent state snapshots go.',
    'destinations:',
    '  offsite:',
    '    type: s3',
    '    endpoint: https://s3.example.com',
    '    region: eu-central-1',
    '    bucket: acme-todo-backups',
    '    access_key_secret: S3_ACCESS_KEY',
    '    secret_key_secret: S3_SECRET_KEY',
  ]),
  ...block('backups', all('backups', 'db'), [
    '',
    '# Runs dump-db, then uploads the db-dumps volume, every night at 01:00 UTC.',
    'backups:',
    '  main-db:',
    '    app: postgres',
    '    volume: db-dumps',
    '    schedule: "0 1 * * *"',
    '    destination: offsite',
    '    before: dump-db',
    '    retention:',
    '      keep: 14',
  ]),
  ...block('state_backup', all('backups'), [
    '',
    "# A daily snapshot of the agent's own state.",
    'state_backup:',
    '  destination: offsite',
    '  schedule: "17 3 * * *"',
    '  keep: 14',
  ]),

  ...block('ingress', all('public'), [
    '',
    '# Berthy owns the Cloudflare tunnel, its routes and DNS records.',
    'ingress:',
    '  cloudflare:',
    '    account_id: 0123456789abcdef0123456789abcdef',
    '    api_token_secret: CLOUDFLARE_API_TOKEN',
    '    image: cloudflare/cloudflared:2026.11.0',
    '    tunnel: todo',
    '    dns: true',
  ]),

  ...block('probes', all('alerts'), [
    '',
    '# Checks the agent runs on a schedule.',
    'probes:',
    '  api-health:',
    '    service:',
    '      app: api',
    '      role: web',
    '      port: 8080',
    '      path: /health',
    '    interval: 30s',
    '    failures: 3',
  ]),
  ...block('probes.public', all('alerts', 'public'), [
    '  public-site:',
    '    http: https://todo.example.com/health',
  ]),
  ...block('alerts', all('alerts'), [
    '',
    'alerts:',
    '  telegram:',
    '    bot_token_secret: TELEGRAM_BOT_TOKEN',
    '    chat_id: "-1001234567890"',
  ]),
];

/** The manifest for a selection, one keyed line at a time. */
export function manifestLines(selection: Selection): Line[] {
  const lines: Line[] = [];
  for (const entry of TEMPLATE) {
    const text = entry.text(selection);
    if (text !== null) lines.push({ key: entry.key, text });
  }
  return lines;
}

export const manifestText = (selection: Selection) =>
  manifestLines(selection)
    .map((l) => l.text)
    .join('\n') + '\n';

export type Op =
  | { type: 'keep'; key: string; text: string }
  | { type: 'edit'; key: string; from: string; to: string }
  | { type: 'remove'; key: string; text: string }
  | { type: 'add'; key: string; text: string };

const ORDER = new Map(TEMPLATE.map((e, i) => [e.key, i]));

/** The difference between two manifests, in document order. Both must come from `manifestLines`. */
export function diffLines(before: readonly Line[], after: readonly Line[]): Op[] {
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    const a = before[i];
    const b = after[j];
    const ra = a ? ORDER.get(a.key)! : Infinity;
    const rb = b ? ORDER.get(b.key)! : Infinity;
    if (ra === rb) {
      ops.push(
        a.text === b.text
          ? { type: 'keep', key: a.key, text: a.text }
          : { type: 'edit', key: a.key, from: a.text, to: b.text },
      );
      i++;
      j++;
    } else if (ra < rb) {
      ops.push({ type: 'remove', key: a.key, text: a.text });
      i++;
    } else {
      ops.push({ type: 'add', key: b.key, text: b.text });
      j++;
    }
  }
  return ops;
}

export type TokenKind = 'key' | 'str' | 'num' | 'com' | 'punct' | 'plain';
export type Token = { kind: TokenKind; text: string };

// The scalar kinds Shiki's YAML grammar gives the same values (see berthy-themes.ts): unquoted
// text is a string, `true`, `false`, `null` and numbers are constants.
function scalar(text: string): TokenKind {
  if (/^(true|false|null|~)$/.test(text)) return 'num';
  if (/^-?\d+(\.\d+)?$/.test(text)) return 'num';
  return 'str';
}

function value(text: string, out: Token[]) {
  if (text.startsWith('[') && text.endsWith(']')) {
    for (const part of text.split(/("[^"]*"|[[\],]|\s+)/)) {
      if (!part) continue;
      if (/^[[\],]$/.test(part)) out.push({ kind: 'punct', text: part });
      else if (/^\s+$/.test(part)) out.push({ kind: 'plain', text: part });
      else out.push({ kind: part.startsWith('"') ? 'str' : scalar(part), text: part });
    }
    return;
  }
  out.push({ kind: text.startsWith('"') ? 'str' : scalar(text), text });
}

/**
 * Colours one line of the manifest. It knows the YAML this template uses, not all of YAML:
 * comments, `key: value`, `- item`, flow lists and quoted strings.
 */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const indent = /^\s*/.exec(text)![0];
  if (indent) out.push({ kind: 'plain', text: indent });
  let rest = text.slice(indent.length);
  if (rest.startsWith('#')) {
    out.push({ kind: 'com', text: rest });
    return out;
  }
  if (rest.startsWith('- ')) {
    out.push({ kind: 'punct', text: '-' }, { kind: 'plain', text: ' ' });
    rest = rest.slice(2);
  }
  const pair = /^([\w.-]+)(:)( +|$)(.*)$/.exec(rest);
  if (pair) {
    out.push({ kind: 'key', text: pair[1] }, { kind: 'punct', text: pair[2] });
    if (pair[3]) out.push({ kind: 'plain', text: pair[3] });
    if (pair[4]) value(pair[4], out);
  } else if (rest) {
    value(rest, out);
  }
  return out;
}
