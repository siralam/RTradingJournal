import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { encodePathSegment, type RtjApiClient } from '../client.js';
import {
  compactObject,
  DESTRUCTIVE_ANNOTATIONS,
  jsonResult,
  nonEmptyIdSchema,
  READ_ONLY_ANNOTATIONS,
  runTool,
  UPDATE_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from './helpers.js';

export function registerTagTools(
  server: McpServer,
  client: RtjApiClient,
): void {
  server.registerTool(
    'list_tags',
    {
      title: 'List tags',
      description: 'Returns all active tags (id, name, color) for the user.',
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () =>
      runTool(async () => {
        const data = await client.requestJson<unknown>('GET', '/tags');
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'create_tag',
    {
      title: 'Create a tag',
      description: 'Creates a new coloured tag label.',
      inputSchema: {
        name: z.string().trim().min(1).max(100),
        color: z
          .string()
          .trim()
          .optional()
          .describe('Optional hex color (e.g. "#3B82F6").'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const data = await client.requestJson<unknown>('POST', '/tags', {
          body: compactObject(input),
        });
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'update_tag',
    {
      title: 'Update a tag',
      description: 'Updates a tag name or color.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Tag ID.'),
        name: z.string().trim().min(1).max(100).optional(),
        color: z.string().trim().optional(),
      },
      annotations: UPDATE_ANNOTATIONS,
    },
    ({ id, ...rest }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        const data = await client.requestJson<unknown>(
          'PUT',
          `/tags/${safeId}`,
          { body: compactObject(rest) },
        );
        return jsonResult(data);
      }),
  );

  server.registerTool(
    'delete_tag',
    {
      title: 'Soft-delete a tag',
      description:
        'Soft-deletes a single tag. Confirm with the user before calling.',
      inputSchema: {
        id: nonEmptyIdSchema.describe('Tag ID to soft-delete.'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    ({ id }) =>
      runTool(async () => {
        const safeId = encodePathSegment(id, 'id');
        await client.requestJson<void>('DELETE', `/tags/${safeId}`);
        return jsonResult({ deleted: true, id });
      }),
  );
}
