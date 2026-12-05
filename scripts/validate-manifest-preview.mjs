// Checks that every manifest the home page's live preview can show passes `berthy config validate`.
// Needs a Berthy CLI: `berthy` on PATH, or BERTHY=/path/to/berthy. CI has none, so this runs by hand
// (npm run check:preview) after a change to src/lib/manifest-preview.ts or a new Berthy release.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { PARTS, manifestText } from '../src/lib/manifest-preview.ts';

const berthy = process.env.BERTHY || 'berthy';

// Trimmed copies of examples/todo/deploy/*.yml in the berthy repository: what validation reads.
const compose = {
  'postgres.yml': `services:
  postgres:
    image: postgres:17.2-alpine
    environment:
      POSTGRES_DB: \${POSTGRES_DB}
      POSTGRES_USER: \${POSTGRES_USER}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql/data
      - db-dumps:/backups
    networks:
      todo:
        aliases: [todo-db]
volumes:
  pgdata:
  db-dumps:
networks:
  todo:
    external: true
    name: \${BERTHY_NETWORK}
`,
  'redis.yml': `services:
  redis:
    image: redis:7.4-alpine
    environment:
      REDIS_PASSWORD: \${REDIS_PASSWORD}
    networks:
      todo:
        aliases: [todo-redis]
networks:
  todo:
    external: true
    name: \${BERTHY_NETWORK}
`,
};

const version = spawnSync(berthy, ['version'], { encoding: 'utf8' });
if (version.error || version.status !== 0) {
  console.error(`cannot run ${berthy}: ${version.error?.message ?? version.stderr}`);
  process.exit(2);
}
console.log(`using ${version.stdout.trim()}`);

const dir = mkdtempSync(join(tmpdir(), 'berthy-preview-'));
mkdirSync(join(dir, 'deploy'));
for (const [name, text] of Object.entries(compose)) writeFileSync(join(dir, 'deploy', name), text);

let failed = 0;
const total = 2 ** PARTS.length;
try {
  for (let mask = 0; mask < total; mask++) {
    const selection = new Set(PARTS.filter((_, i) => mask & (1 << i)).map((p) => p.id));
    writeFileSync(join(dir, 'berthy.yml'), manifestText(selection));
    const run = spawnSync(berthy, ['config', 'validate', '-e', 'prod', '--manifest-dir', dir], {
      encoding: 'utf8',
    });
    const out = (run.stdout + run.stderr).trim();
    // A pass prints "manifest valid" and nothing else: a warning counts as a failure here.
    if (run.status !== 0 || out !== 'manifest valid') {
      failed++;
      console.error(`\n[${[...selection].join(', ') || 'nothing'}] exit ${run.status}\n${out}`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`${total - failed} of ${total} combinations valid`);
process.exit(failed ? 1 : 0);
