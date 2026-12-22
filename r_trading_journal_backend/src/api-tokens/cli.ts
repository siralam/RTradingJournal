import '../prisma/prisma-decimal';
import { PrismaService } from '../prisma/prisma.service';
import { API_TOKEN_SCOPES } from './api-token-scopes';
import { ApiTokensService } from './api-tokens.service';

/**
 * Production-safe CLI for personal API token management.
 *
 * Lives under `src/api-tokens/` so `nest build` compiles it into
 * `dist/api-tokens/cli.js` (usable inside the production Docker `api` image
 * where `ts-node` and `scripts/` are omitted). Never imported by NestJS.
 *
 * Usage (production container):
 *   docker compose exec api node dist/api-tokens/cli.js create --email you@example.com --name antigravity-mcp [--scopes portfolio:read,export:read,market:read,journal:write] [--expires-days 90]
 *   docker compose exec api node dist/api-tokens/cli.js list --email you@example.com
 *   docker compose exec api node dist/api-tokens/cli.js revoke --email you@example.com (--id <uuid> | --prefix <rtj_xxxxxxxx>)
 *
 * Security: `revoke` accepts `--id` or `--prefix` ONLY — never a raw token on
 * argv (which would leak into shell history and `ps`). Unknown flags are
 * rejected before connecting to Postgres so typos like `--scope` or
 * `--expire-days` can never silently escalate scopes or drop expiry.
 */

type CliCommand = 'create' | 'list' | 'revoke';

const ALLOWED_FLAGS: Record<CliCommand, ReadonlySet<string>> = {
  create: new Set(['email', 'name', 'scopes', 'expires-days']),
  list: new Set(['email']),
  revoke: new Set(['email', 'id', 'prefix']),
};

interface ParsedArgs {
  command: string | undefined;
  helpRequested: boolean;
  flags: Map<string, string>;
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  if (
    argv.length === 0 ||
    argv.includes('--help') ||
    argv.includes('-h') ||
    argv[0] === 'help'
  ) {
    return { command: argv[0], helpRequested: true, flags: new Map() };
  }

  const [command, ...rest] = argv;
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
    const eqIndex = arg.indexOf('=');
    if (eqIndex !== -1) {
      const key = arg.slice(2, eqIndex);
      const val = arg.slice(eqIndex + 1);
      flags.set(key, val);
    } else {
      const key = arg.slice(2);
      const val = rest[i + 1];
      if (val === undefined || val.startsWith('--')) {
        throw new Error(`Missing value for --${key}`);
      }
      flags.set(key, val);
      i += 1;
    }
  }
  return { command, helpRequested: false, flags };
}

function isCliCommand(value: string | undefined): value is CliCommand {
  return value === 'create' || value === 'list' || value === 'revoke';
}

function requireFlag(flags: Map<string, string>, name: string): string {
  const val = flags.get(name)?.trim();
  if (!val) {
    throw new Error(`Missing required flag --${name}`);
  }
  return val;
}

function validateAllowedFlags(
  command: CliCommand,
  flags: Map<string, string>,
): void {
  if (flags.has('token')) {
    throw new Error(
      'Refusing --token on argv (leaks into shell history). Use --id or --prefix.',
    );
  }
  const allowed = ALLOWED_FLAGS[command];
  for (const key of flags.keys()) {
    if (!allowed.has(key)) {
      throw new Error(
        `Unknown flag --${key} for "${command}". Allowed flags: ${[...allowed].map((f) => `--${f}`).join(', ')}`,
      );
    }
  }
}

function usage(): string {
  return [
    'Usage: node dist/api-tokens/cli.js <create|list|revoke> [options]',
    '',
    'Commands:',
    `  create  --email <email> --name <label> [--scopes <csv>] [--expires-days <N>]`,
    `          Default scopes: ${API_TOKEN_SCOPES.join(',')}`,
    '  list    --email <email>',
    '  revoke  --email <email> (--id <uuid> | --prefix <rtj_xxxxxxxx>)',
  ].join('\n');
}

export async function runCli(
  argv: readonly string[],
  prismaFactory: () => PrismaService = () => new PrismaService(),
): Promise<void> {
  const { command, helpRequested, flags } = parseCliArgs(argv);
  if (helpRequested) {
    console.log(usage());
    return;
  }

  // Validate command & all command-specific flags BEFORE opening Postgres.
  if (!isCliCommand(command)) {
    throw new Error(`Unknown command "${String(command)}".\n\n${usage()}`);
  }
  validateAllowedFlags(command, flags);

  const email = requireFlag(flags, 'email').toLowerCase();

  let createArgs: {
    name: string;
    scopes: string[];
    expiresAt: Date | null;
  } | null = null;
  let revokeArgs: { id?: string; prefix?: string } | null = null;

  if (command === 'create') {
    const name = requireFlag(flags, 'name');
    const scopes = flags.has('scopes')
      ? (flags.get('scopes') ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      : [...API_TOKEN_SCOPES];

    let expiresAt: Date | null = null;
    if (flags.has('expires-days')) {
      const days = Number(flags.get('expires-days'));
      if (!Number.isInteger(days) || days <= 0 || days > 3650) {
        throw new Error('--expires-days must be a positive integer (1..3650)');
      }
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    }
    createArgs = { name, scopes, expiresAt };
  } else if (command === 'revoke') {
    const id = flags.get('id')?.trim();
    const prefix = flags.get('prefix')?.trim();
    if ((id && prefix) || (!id && !prefix)) {
      throw new Error('Provide exactly one of --id <uuid> or --prefix <str>');
    }
    revokeArgs = { id, prefix };
  }

  const prisma = prismaFactory();
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });
    if (!user) {
      throw new Error(`No user found with email: ${email}`);
    }

    const service = new ApiTokensService(prisma);

    if (command === 'create' && createArgs) {
      const created = await service.createToken(user.id, createArgs);
      console.log('API token created (store this secret now — shown once):');
      console.log(`  id:        ${created.id}`);
      console.log(`  name:      ${created.name}`);
      console.log(`  prefix:    ${created.tokenPrefix}`);
      console.log(`  scopes:    ${created.scopes.join(', ')}`);
      console.log(
        `  expiresAt: ${created.expiresAt ? created.expiresAt.toISOString() : 'never'}`,
      );
      console.log(`  token:     ${created.plaintextToken}`);
      return;
    }

    if (command === 'list') {
      const tokens = await service.listTokens(user.id);
      if (tokens.length === 0) {
        console.log(`No API tokens for ${user.email}.`);
        return;
      }
      for (const t of tokens) {
        const status = t.revokedAt
          ? `REVOKED (${t.revokedAt.toISOString()})`
          : t.expiresAt && t.expiresAt.getTime() <= Date.now()
            ? `EXPIRED (${t.expiresAt.toISOString()})`
            : 'ACTIVE';
        console.log(
          `${t.id}  ${t.tokenPrefix}  [${status}]  "${t.name}"  scopes=${t.scopes.join(',')}  lastUsed=${t.lastUsedAt ? t.lastUsedAt.toISOString() : 'never'}`,
        );
      }
      return;
    }

    if (command === 'revoke' && revokeArgs) {
      const revoked = revokeArgs.id
        ? await service.revokeToken(user.id, revokeArgs.id)
        : await service.revokeTokenByPrefix(user.id, revokeArgs.prefix!);
      console.log(
        `Revoked API token ${revoked.id} (${revoked.tokenPrefix}, "${revoked.name}") at ${revoked.revokedAt?.toISOString() ?? 'now'}.`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void runCli(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
