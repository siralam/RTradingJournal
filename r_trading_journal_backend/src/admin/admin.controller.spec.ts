import 'reflect-metadata';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { AdminController } from './admin.controller';
import type { AdminSupportService } from './admin-support.service';
import type { RolesService } from './roles.service';
import type { AdminUsersService } from './admin-users.service';
import type { AdminAiUsageService } from './admin-ai-usage.service';
import type { AdminAnnouncementsService } from './admin-announcements.service';

describe('AdminController guards', () => {
  it('is protected class-level by JwtAuthGuard then AdminGuard', () => {
    const guards = (Reflect.getMetadata('__guards__', AdminController) ??
      []) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(AdminGuard);
    // Order matters: JwtAuthGuard must run first so AdminGuard can read req.user.
    expect(guards.indexOf(JwtAuthGuard)).toBeLessThan(
      guards.indexOf(AdminGuard),
    );
  });
});

describe('AdminController attachment response', () => {
  /**
   * These headers are the read-path half of ADR-74's magic-byte residual:
   * sniffing is a prefix check, so a stored object can be a polyglot, and
   * serving it bare would satisfy the feature while silently removing the
   * mitigation. Three separate comments say so; this is the check that makes
   * dropping one fail instead of merely contradicting a comment.
   */
  function buildReply() {
    const headers: Record<string, string> = {};
    const sent: unknown[] = [];
    const reply = {
      header(name: string, value: string) {
        headers[name] = value;
        return reply;
      },
      send(payload: unknown) {
        sent.push(payload);
        return reply;
      },
    };
    return { reply: reply as unknown as FastifyReply, headers, sent };
  }

  const attachment = {
    body: Buffer.from('PNGBYTES'),
    contentType: 'image/png',
    filename: 'screenshot-req-1.png',
  };

  function buildController(support: { getAttachment: jest.Mock }) {
    return new AdminController(
      {} as RolesService,
      {} as AdminUsersService,
      {} as AdminAiUsageService,
      {} as AdminAnnouncementsService,
      support as unknown as AdminSupportService,
    );
  }

  it('serves the bytes with the stored type and the anti-sniffing headers', async () => {
    const support = {
      getAttachment: jest.fn().mockResolvedValue(attachment),
    };
    const { reply, headers, sent } = buildReply();

    await buildController(support).getSupportRequestAttachment('req-1', reply);

    expect(headers['Content-Type']).toBe('image/png');
    // `attachment`, not `inline`: a polyglot must never be rendered by a
    // direct navigation to this URL.
    expect(headers['Content-Disposition']).toBe(
      'attachment; filename="screenshot-req-1.png"',
    );
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    // User-submitted content fetched under an admin's credentials must not
    // be retained by the browser or an intermediary.
    expect(headers['Cache-Control']).toBe('private, no-store');
    expect(sent).toEqual([attachment.body]);
  });

  it('takes the content type from the service, never a hardcoded one', async () => {
    const support = {
      getAttachment: jest.fn().mockResolvedValue({
        ...attachment,
        contentType: 'image/webp',
        filename: 'screenshot-req-1.webp',
      }),
    };
    const { reply, headers } = buildReply();

    await buildController(support).getSupportRequestAttachment('req-1', reply);

    expect(headers['Content-Type']).toBe('image/webp');
    expect(headers['Content-Disposition']).toContain('.webp');
  });
});
