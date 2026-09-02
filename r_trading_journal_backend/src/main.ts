import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import { ShutdownSignal, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { parseTrustProxy } from './common/trust-proxy';
import {
  allowServerTimingHeader,
  parseCollectSpans,
  parseRequestTimingMode,
  parseSlowRequestMs,
  registerRequestTiming,
} from './common/request-timing';
import { MAX_UPLOAD_BYTES } from './import/import.constants';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // trustProxy decides whether `req.ip` honours X-Forwarded-For — which
    // feeds the per-IP auth rate limits and audit logs. Default is OFF: the
    // current deployment publishes the api port directly (no proxy in the
    // API path — see DEPLOY.md), so trusting the header would let any
    // client forge a fresh req.ip per request and bypass the throttler.
    // When a sanitizing reverse proxy (e.g. Caddy) fronts the API, set
    // TRUST_PROXY — accepted forms in common/trust-proxy.ts.
    new FastifyAdapter({
      trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    }),
  );

  const isProduction = process.env.NODE_ENV === 'production';

  // Per-request duration log (+ a Server-Timing header in local dev/test only).
  // Registered here, before any route is defined, so its hooks apply to the
  // whole instance — Fastify only runs a hook against routes registered AFTER
  // it. That covers every Nest route, preflight OPTIONS, the multipart size
  // limit and throttler 429s; truly pre-routing failures (malformed HTTP,
  // oversized headers) are handled below Fastify's hook layer and are NOT.
  //
  // The header is gated because the API port is internet-reachable and the
  // value is a network-noise-free read of server handling time — a clean
  // oracle against the deliberately timing-padded auth paths (ADR-65). The
  // gate is an allow-list of known non-production environments, NOT
  // `!== 'production'`, so an unset or mis-cased NODE_ENV fails CLOSED. The
  // boot-time warning below exists because an armed oracle must never be a
  // silent state — the same defense-in-depth the COOKIE_SECRET /
  // TURNSTILE_SECRET gates below apply to compose's own `${VAR:?}` guards.
  const emitServerTimingHeader = allowServerTimingHeader(process.env.NODE_ENV);
  if (emitServerTimingHeader) {
    console.warn(
      `[RequestTiming] Server-Timing header is ENABLED (NODE_ENV=${process.env.NODE_ENV ?? '<unset>'}). ` +
        'This exposes server handling time to any caller and must never be on ' +
        'for an internet-reachable deployment — see DECISIONS.md ADR-65.',
    );
  }
  registerRequestTiming(
    app.getHttpAdapter().getInstance(),
    parseRequestTimingMode(process.env.REQUEST_TIMING),
    parseSlowRequestMs(process.env.REQUEST_TIMING_SLOW_MS),
    emitServerTimingHeader,
    parseCollectSpans(process.env.REQUEST_TIMING_SPANS),
  );

  // Graceful shutdown on SIGTERM (docker compose stop/restart) and SIGINT
  // (local Ctrl+C) — an explicit list so dev-tooling signals like SIGUSR2
  // are not intercepted. The container entrypoint `exec`s node as PID 1,
  // and PID 1 ignores signals it has no handler for — without this, docker
  // waits the full stop grace period (10s default) and then SIGKILLs,
  // dropping in-flight responses and never running the Prisma/Redis
  // disconnect hooks (they live in onApplicationShutdown so they fire only
  // AFTER the HTTP server has stopped accepting and drained in-flight
  // requests). Docker's grace period bounds the drain.
  app.enableShutdownHooks([ShutdownSignal.SIGTERM, ShutdownSignal.SIGINT]);

  // Register cookie parser. Used by the onboarding flow's trusted-device
  // cookie (`r_tj_td`) — see ONBOARDING_REVAMP_PROGRESS.md. `secret` enables
  // signed cookies via reply.setCookie({ signed: true }) when callers need
  // it; the trusted-device value carries its own SHA-256 verification token
  // so it doesn't rely on the signed-cookie machinery, but other future
  // cookies may. In production COOKIE_SECRET must be set to a strong random
  // value; in dev we fall back to a constant placeholder so the server
  // still boots without configuration.
  //
  // Defense-in-depth: docker-compose uses ${COOKIE_SECRET:?...} which
  // catches UNSET, but an operator setting `COOKIE_SECRET=` (empty
  // string) in .env would slip through. The fail-fast below catches
  // both missing AND placeholder/empty values in production.
  const rawCookieSecret = process.env.COOKIE_SECRET;
  const cookieSecret =
    rawCookieSecret && rawCookieSecret.length > 0
      ? rawCookieSecret
      : 'dev-only-cookie-secret-change-in-production';
  if (
    process.env.NODE_ENV === 'production' &&
    (rawCookieSecret === undefined ||
      rawCookieSecret.length === 0 ||
      rawCookieSecret === 'dev-only-cookie-secret-change-in-production')
  ) {
    throw new Error(
      'COOKIE_SECRET must be set to a strong random value in production ' +
        '(empty or unset → would use the dev placeholder). Generate with ' +
        '`openssl rand -hex 32` and set in your environment.',
    );
  }
  // JWT_SECRET — the most critical secret (session + onboarding token
  // signing key) — has the same production fail-fast, but it lives in
  // src/auth/jwt-secret.ts so it fires at AuthModule init for every
  // entrypoint, not just this bootstrap. Unset / empty / placeholder in
  // production already threw inside NestFactory.create above.
  //
  // Same gate for TURNSTILE_SECRET: empty would silently disable CAPTCHA
  // and defeat the onboarding anti-enumeration design.
  if (
    process.env.NODE_ENV === 'production' &&
    (process.env.TURNSTILE_SECRET === undefined ||
      process.env.TURNSTILE_SECRET.length === 0)
  ) {
    throw new Error(
      'TURNSTILE_SECRET must be set in production. An empty or unset ' +
        'value makes CaptchaService accept every token and disables the ' +
        'onboarding anti-enumeration defence. Set in your environment.',
    );
  }
  await app.register(fastifyCookie, { secret: cookieSecret });

  // Multipart file uploads (the data-import CSV route, ADR-41). The fileSize
  // limit rejects an oversized upload at the transport layer before it is
  // buffered; `files: 1` keeps a single CSV per request. TWO routes read
  // multipart — the CSV import and `POST /support/requests` — and every
  // other route stays JSON. The support reader passes its OWN tighter
  // limits to `req.parts()`, but still relies on the `throwFileSizeLimit`
  // default set here, so narrowing this registration affects both.
  await app.register(fastifyMultipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10 },
  });

  // Enable CORS for frontend. Origins are env-driven so the deployed
  // instance can allow its public domain without a code change; falls
  // back to local dev ports when CORS_ORIGINS is unset.
  const corsOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  if (corsOrigins.length === 0 && isProduction) {
    console.warn(
      '[CORS] CORS_ORIGINS is unset in production — falling back to ' +
        'localhost dev origins. Browser requests from the real web ' +
        'origin will be blocked. Set CORS_ORIGINS in .env.',
    );
  }
  app.enableCors({
    origin:
      corsOrigins.length > 0
        ? corsOrigins
        : [
            'http://localhost:5173',
            'http://localhost:3000',
            // The separate admin-console SPA's dev server (ADR-52).
            'http://localhost:3002',
          ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    // Server-Timing carries the server-side handling duration. Without this
    // the browser hides it from cross-origin responses, and the web app is
    // always cross-origin to the API (separate hosts — see CORS_ORIGINS).
    // A no-op wherever the header is not sent at all, which is everywhere
    // except local dev/test (ADR-65) — every deployed box runs the compose
    // file with NODE_ENV=production.
    exposedHeaders: ['Server-Timing'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Swagger Configuration
  const config = new DocumentBuilder()
    .setTitle('R Trading Journal API')
    .setDescription(
      'API documentation for R Trading Journal - A portfolio tracking and analytics application',
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Enter JWT token',
        in: 'header',
      },
      'JWT-auth',
    )
    .addTag('auth', 'Authentication endpoints')
    .addTag('users', 'User management endpoints')
    .addTag('positions', 'Position management endpoints')
    .addTag('transactions', 'Transaction management endpoints')
    .build();

  // Do not expose the full API surface publicly in production. The API
  // port is reachable from the internet on the Droplet, so Swagger is
  // LOCAL-DEV only — every deployed box runs the compose file with
  // NODE_ENV=production (also baked into the Dockerfile), so no deployment
  // gets Swagger. NOTE this gate is fail-OPEN on an unset NODE_ENV, unlike
  // the Server-Timing gate above; the inconsistency is deliberate for now and
  // recorded in DECISIONS.md ADR-65 + TODO.md (inverting it here would break
  // local dev, which runs with NODE_ENV unset).
  if (!isProduction) {
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
    });
  }

  const port = Number(process.env.PORT) || 3000;
  await app.listen({
    port,
    host: '0.0.0.0',
  });

  console.log(`🚀 Application is running on: http://localhost:${port}`);
  console.log(`📚 Swagger documentation: http://localhost:${port}/api`);
}
void bootstrap();
