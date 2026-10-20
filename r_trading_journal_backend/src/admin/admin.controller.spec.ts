import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { AdminController } from './admin.controller';
import type { AdminSupportService } from './admin-support.service';
import type { RolesService } from './roles.service';
import type { AdminUsersService } from './admin-users.service';
import type { AdminAiUsageService } from './admin-ai-usage.service';
import type { AdminAnnouncementsService } from './admin-announcements.service';
import type { AdminRoadmapService } from './admin-roadmap.service';
import type { AdminDataHealthService } from './admin-data-health.service';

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
   * These headers are the read-path half of the magic-byte residual in image-sniff.ts:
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
      {} as AdminRoadmapService,
      {} as AdminDataHealthService,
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

describe('AdminController roadmap routes', () => {
  function buildController(roadmap: Partial<Record<string, jest.Mock>>) {
    return new AdminController(
      {} as RolesService,
      {} as AdminUsersService,
      {} as AdminAiUsageService,
      {} as AdminAnnouncementsService,
      {} as AdminSupportService,
      roadmap as unknown as AdminRoadmapService,
      {} as AdminDataHealthService,
    );
  }

  /**
   * Every roadmap WRITE must live on this controller, because this is the one
   * with AdminGuard. `RoadmapController` — the route signed-in users hit — is
   * JwtAuthGuard-only, and its own spec pins it to a single read. Together the
   * two make "a user cannot write to the roadmap" a checked property rather
   * than a convention.
   */
  it('delegates each route to the admin roadmap service', async () => {
    const roadmap = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue(undefined),
      reorder: jest.fn().mockResolvedValue([]),
    };
    const controller = buildController(roadmap);
    const body = { en: { title: 't', description: 'd' } };

    await controller.listRoadmap();
    await controller.createRoadmapItem(body);
    await controller.updateRoadmapItem('id-1', body);
    await controller.deleteRoadmapItem('id-1');
    await controller.reorderRoadmap({ ids: ['id-1'] });

    expect(roadmap.list).toHaveBeenCalledTimes(1);
    expect(roadmap.create).toHaveBeenCalledWith(body);
    expect(roadmap.update).toHaveBeenCalledWith('id-1', body);
    expect(roadmap.remove).toHaveBeenCalledWith('id-1');
    expect(roadmap.reorder).toHaveBeenCalledWith({ ids: ['id-1'] });
  });

  /**
   * The delegation test above proves each method calls the service; this pins
   * the part that actually carries the authorization property — that these
   * verbs and paths live on the AdminGuard-protected controller. A route
   * silently moved elsewhere would still pass the delegation test.
   */
  it.each([
    ['listRoadmap', RequestMethod.GET, 'roadmap'],
    ['createRoadmapItem', RequestMethod.POST, 'roadmap'],
    ['updateRoadmapItem', RequestMethod.PATCH, 'roadmap/:id'],
    ['deleteRoadmapItem', RequestMethod.DELETE, 'roadmap/:id'],
    ['reorderRoadmap', RequestMethod.POST, 'roadmap/reorder'],
  ])('routes %s as the documented verb and path', (handler, verb, path) => {
    const proto = AdminController.prototype as unknown as Record<
      string,
      unknown
    >;
    const target = proto[handler] as object;
    expect(Reflect.getMetadata('method', target)).toBe(verb);
    expect(Reflect.getMetadata('path', target)).toBe(path);
  });

  it('answers a delete with 204 and no body', () => {
    const proto = AdminController.prototype as unknown as Record<
      string,
      unknown
    >;
    const httpCode: unknown = Reflect.getMetadata(
      '__httpCode__',
      proto.deleteRoadmapItem as object,
    );
    expect(httpCode).toBe(204);
  });
});
