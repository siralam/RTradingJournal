import { FastifyRequest } from 'fastify';
import { User } from '@prisma/client';

export type AuthenticatedRequest = FastifyRequest & { user: User };
