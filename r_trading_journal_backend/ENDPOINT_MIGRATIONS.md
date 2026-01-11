# Endpoint Migration Guide

## Overview
This document provides instructions for migrating remaining Supabase endpoints to NestJS backend. Follow these patterns to ensure consistency with the existing codebase.

## Migration Pattern (Reference: Checkpoint 6.1)

### 1. Backend Implementation

#### Step 1: Create/Update Module, Service, Controller
```bash
# If module doesn't exist
nest g module <feature>
nest g service <feature>
nest g controller <feature>
```

#### Step 2: Create DTOs with Validation
```typescript
// dto/create-<entity>.dto.ts
import { IsString, IsOptional, IsArray } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class Create<Entity>Dto {
  @ApiProperty({ description: '...', example: '...' })
  @IsString()
  field: string;
  
  @ApiProperty({ required: false })
  @IsOptional()
  @IsArray()
  tags?: string[];
}
```

#### Step 3: Implement Service Methods
```typescript
// <feature>.service.ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class <Feature>Service {
  constructor(private prisma: PrismaService) {}
  
  async findAll(userId: string, page: number, pageSize: number, search?: string) {
    const skip = (page - 1) * pageSize;
    const where = {
      userId,
      ...(search && {
        OR: [
          { field1: { contains: search, mode: 'insensitive' } },
          { field2: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    
    const [data, totalItems] = await Promise.all([
      this.prisma.<entity>.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.<entity>.count({ where }),
    ]);
    
    return {
      data,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / pageSize),
      },
    };
  }
  
  async create(userId: string, dto: Create<Entity>Dto) {
    return this.prisma.<entity>.create({
      data: { ...dto, userId },
    });
  }
  
  async update(id: string, userId: string, dto: Update<Entity>Dto) {
    // Verify ownership
    const entity = await this.prisma.<entity>.findUnique({ where: { id } });
    if (!entity || entity.userId !== userId) {
      throw new NotFoundException('Not found');
    }
    return this.prisma.<entity>.update({ where: { id }, data: dto });
  }
  
  async delete(id: string, userId: string) {
    // Verify ownership
    const entity = await this.prisma.<entity>.findUnique({ where: { id } });
    if (!entity || entity.userId !== userId) {
      throw new NotFoundException('Not found');
    }
    return this.prisma.<entity>.delete({ where: { id } });
  }
}
```

#### Step 4: Implement Controller with Guards
```typescript
// <feature>.controller.ts
import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('<feature>')
@Controller('<feature>')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class <Feature>Controller {
  constructor(private service: <Feature>Service) {}
  
  @Get()
  @ApiOperation({ summary: 'List <entities>' })
  async findAll(
    @Request() req,
    @Query('page') page: number = 1,
    @Query('pageSize') pageSize: number = 50,
    @Query('search') search?: string,
  ) {
    return this.service.findAll(req.user.id, page, pageSize, search);
  }
  
  @Post()
  @ApiOperation({ summary: 'Create <entity>' })
  async create(@Request() req, @Body() dto: Create<Entity>Dto) {
    return this.service.create(req.user.id, dto);
  }
  
  @Put(':id')
  @ApiOperation({ summary: 'Update <entity>' })
  async update(@Request() req, @Param('id') id: string, @Body() dto: Update<Entity>Dto) {
    return this.service.update(id, req.user.id, dto);
  }
  
  @Delete(':id')
  @ApiOperation({ summary: 'Delete <entity>' })
  async delete(@Request() req, @Param('id') id: string) {
    return this.service.delete(id, req.user.id);
  }
}
```

### 2. Frontend API Update

#### Update `frontend/utils/api.ts`
```typescript
// ============================================================================
// <FEATURE> API - Migrated to NestJS
// ============================================================================

export async function get<Entities>(): Promise<Entity[]> {
  const response = await fetch(`${NESTJS_API_BASE}/<entities>?page=1&pageSize=10000`, {
    headers: getNestJSHeaders()
  })
  if (!response.ok) throw new Error('Failed to fetch')
  const result = await response.json()
  return result.data || result
}

export async function create<Entity>(data: Omit<Entity, 'id' | 'createdAt'>): Promise<Entity> {
  const response = await fetch(`${NESTJS_API_BASE}/<entities>`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(data)
  })
  if (!response.ok) throw new Error('Failed to create')
  return response.json()
}

export async function update<Entity>(id: string, data: Partial<Entity>): Promise<Entity> {
  const response = await fetch(`${NESTJS_API_BASE}/<entities>/${id}`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(data)
  })
  if (!response.ok) throw new Error('Failed to update')
  return response.json()
}

export async function delete<Entity>(id: string) {
  const response = await fetch(`${NESTJS_API_BASE}/<entities>/${id}`, {
    method: 'DELETE',
    headers: getNestJSHeaders()
  })
  if (!response.ok) throw new Error('Failed to delete')
  return response.json()
}
```

### 3. Update Prisma Schema (if needed)

```prisma
model <Entity> {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  userId    String   @db.ObjectId
  field1    String
  field2    String?
  tags      String[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)
  
  @@index([userId])
  @@map("<entities>")
}
```

After schema changes:
```bash
npx prisma generate
npx prisma db push
```

## Remaining Endpoints to Migrate

### Priority 1: Complete CRUD for Existing Entities ✅ COMPLETED
- [x] **Positions** - PUT, DELETE, bulk-delete
- [x] **Transactions** - PUT, DELETE, bulk-delete

### Priority 2: Tags Module ✅ COMPLETED
- [x] GET /tags
- [x] POST /tags
- [x] PUT /tags/:id
- [x] DELETE /tags/:id

### Priority 3: User Settings Module ✅ COMPLETED
- [x] GET /user/settings
- [x] PUT /user/settings

### Priority 4: Cashflows Module ✅ COMPLETED
- [x] Full CRUD (GET, POST, PUT, DELETE, bulk-delete)
- [x] GET /recurring-cashflows
- [x] POST /recurring-cashflows
- [x] PUT /recurring-cashflows/:id
- [x] DELETE /recurring-cashflows/:id
- [x] POST /recurring-cashflows/regenerate

### Priority 5: FX Conversions Module ✅ COMPLETED
- [x] Full CRUD (GET, POST, PUT, DELETE, bulk-delete)
- [x] GET /recurring-fx-conversions
- [x] POST /recurring-fx-conversions
- [x] PUT /recurring-fx-conversions/:id
- [x] DELETE /recurring-fx-conversions/:id
- [x] POST /recurring-fx-conversions/regenerate

### Priority 6: Legacy Endpoints ✅ REMOVED
- [x] GET /position-tags - **REMOVED** (now embedded in Position records)
- [x] PUT /position-tags/:ticker - **REMOVED** (use PUT /positions/:id instead)
- [x] GET /positions-metadata - **REMOVED** (now embedded in Position records)
- [x] PUT /positions-metadata/:ticker - **REMOVED** (use PUT /positions/:id instead)

## Key Principles

1. **Always verify ownership** - Check `userId` matches before update/delete
2. **Use JwtAuthGuard** - All endpoints require authentication
3. **Paginate list endpoints** - Return `{ data, pagination }` format
4. **Add Swagger docs** - Use `@ApiOperation`, `@ApiProperty` decorators
5. **Validate DTOs** - Use class-validator decorators
6. **Handle errors** - Throw appropriate NestJS exceptions
7. **Test immediately** - Use Swagger UI or curl to verify each endpoint
8. **Update frontend last** - Only after backend is tested and working

## Testing Checklist (Per Endpoint)

- [ ] Backend endpoint responds correctly
- [ ] Authentication required (401 without token)
- [ ] Ownership verified (can't access other users' data)
- [ ] Validation works (400 for invalid data)
- [ ] Swagger documentation displays correctly
- [ ] Frontend API function updated
- [ ] Frontend UI works with new endpoint
- [ ] No console errors in browser

## Common Pitfalls

1. **Forgetting userId filter** - Always filter by `req.user.id`
2. **Missing ownership check** - Verify ownership in update/delete
3. **Wrong headers** - Use `getNestJSHeaders()` not `getHeaders()`
4. **Pagination format** - Must return `{ data, pagination }` structure
5. **Case sensitivity** - Use `mode: 'insensitive'` for search
6. **Missing Prisma relation** - Ensure User relation exists in schema

## Quick Reference Commands

```bash
# Generate module structure
nest g resource <feature> --no-spec

# Update Prisma
npx prisma generate && npx prisma db push

# Test endpoint
curl -X GET http://localhost:3001/<feature> \
  -H "Authorization: Bearer YOUR_TOKEN"

# View Swagger docs
open http://localhost:3001/api
```

## Migration Order Recommendation

1. Complete Positions & Transactions (finish what's started)
2. Tags (needed by other entities)
3. User Settings (simple, good practice)
4. Cashflows (more complex with recurring)
5. FX Conversions (similar to cashflows)
6. Legacy endpoints (evaluate if still needed)

---

**Reference Implementation:** See Checkpoint 6.1 changes in `auth`, `positions`, and `transactions` modules for working examples.

