# Migration Checkpoints: Supabase Edge Functions → NestJS Backend

## Overview
This document outlines the step-by-step migration from Supabase Edge Functions to a NestJS backend. Each checkpoint is designed to be verifiable before proceeding to the next step.

**Goal**: Migrate to NestJS 11 + TypeScript + Fastify + MongoDB (via Prisma) with modular architecture, dependency injection, and JWT authentication.

**Scope for Initial Migration**: Focus on authentication (login) and core CRUD operations for Positions and Transactions (GET/POST only).

---

## Phase 1: Project Setup & Infrastructure

### Checkpoint 1.1: Initialize NestJS Project Structure
**What to do:**
- Create a new `backend/` directory in the project root
- Initialize NestJS project with Fastify adapter: `npx @nestjs/cli new backend --package-manager npm`
- Select Fastify as the HTTP adapter during setup
- Install core dependencies:
  ```bash
  npm install @nestjs/config @nestjs/passport @nestjs/jwt passport passport-jwt
  npm install @nestjs/mongoose mongoose
  npm install class-validator class-transformer
  npm install bcrypt
  npm install -D @types/passport-jwt @types/bcrypt
  ```

**Verification:**
1. Run `cd backend && npm run start:dev`
2. Server should start successfully on port 3000
3. Visit `http://localhost:3000` - should see "Hello World!"
4. Check that `backend/src/main.ts` exists and uses Fastify
5. Stop the server (Ctrl+C)

**Success Criteria:**
- ✅ NestJS server starts without errors
- ✅ Default route responds with "Hello World!"
- ✅ All dependencies installed successfully

---

### Checkpoint 1.2: Configure Environment & MongoDB Connection (for Prisma)
**What to do:**
- Create `.env` file in `backend/` directory with:
  ```
  MONGODB_URI=mongodb://localhost:27017/r_trading_journal
  JWT_SECRET=your-super-secret-jwt-key-change-in-production
  JWT_EXPIRATION=7d
  PORT=3001
  ```
- Install MongoDB locally or use Docker:
  ```bash
  docker run -d -p 27017:27017 --name mongodb mongo:7
  ```
- Update `backend/src/app.module.ts` to import `ConfigModule`
- Configure global validation pipe in `main.ts`
- Database connection will be handled by **Prisma** (see Checkpoint 1.3); no `MongooseModule` is needed.

**Verification:**
1. Start MongoDB: `docker start mongodb` (if using Docker)
2. Verify MongoDB is running: `docker ps` or check `localhost:27017`
3. Run `npm run start:dev` in backend directory
4. Check console logs for MongoDB connection success message
5. No connection errors should appear

**Success Criteria:**
- ✅ MongoDB is running and accessible
- ✅ Environment variables are loaded
- ✅ Global validation pipe is configured

---

### Checkpoint 1.3: Create Prisma Schema & Generate Client
**What to do:**
- Install Prisma:
  ```bash
  npm install @prisma/client
  npm install -D prisma
  ```
- Initialize Prisma for MongoDB: `npx prisma init --datasource-provider mongodb`
- Create schema in `backend/prisma/schema.prisma` with models:
  - User (id, email, password, name, createdAt, updatedAt)
  - UserSettings (id, userId, currency, rPercentage, includeFXInPerformance)
  - Position (id, userId, ticker, assetType, exchange, entryDate, exitDate, initialStopLoss, currentStopLoss, tags, remarks, createdAt)
  - Transaction (id, userId, positionId, type, ticker, assetType, date, units, price, fees, amount, remarks, tags, createdAt)
- Generate Prisma client: `npx prisma generate`
- Create PrismaService and PrismaModule

**Verification:**
1. Run `npx prisma generate` - should complete without errors
2. Check that `node_modules/.prisma/client` exists
3. Run `npx prisma db push` to sync schema with MongoDB
4. Verify collections created in MongoDB:
   ```bash
   docker exec -it mongodb mongosh
   use r_trading_journal
   show collections
   ```
5. Should see: User, UserSettings, Position, Transaction collections

**Success Criteria:**
- ✅ Prisma schema is valid
- ✅ Prisma client generated successfully
- ✅ Database collections created
- ✅ PrismaService injectable in NestJS

---

## Phase 2: Authentication Module

### Checkpoint 2.1: Create User Module with Signup
**What to do:**
- Generate User module: `nest g module users && nest g service users && nest g controller users`
- Create User DTOs:
  - `CreateUserDto` (email, password, name)
  - `UserResponseDto` (id, email, name, createdAt)
- Implement `UsersService`:
  - `create(createUserDto)` - hash password with bcrypt, create user
  - `findByEmail(email)` - find user by email
  - `findById(id)` - find user by ID
- Implement `UsersController`:
  - `POST /users/signup` endpoint
- Create default user settings on signup

**Verification:**
1. Start server: `npm run start:dev`
2. Test signup with curl or Postman:
   ```bash
   curl -X POST http://localhost:3001/users/signup \
     -H "Content-Type: application/json" \
     -d '{"email":"test@example.com","password":"password123","name":"Test User"}'
   ```
3. Should receive response with user data (without password)
4. Verify in MongoDB:
   ```bash
   docker exec -it mongodb mongosh
   use r_trading_journal
   db.User.find()
   db.UserSettings.find()
   ```
5. Should see user record with hashed password and default settings

**Success Criteria:**
- ✅ Signup endpoint creates user successfully
- ✅ Password is hashed (not plain text in DB)
- ✅ Default user settings created
- ✅ Response excludes password field
- ✅ Duplicate email returns appropriate error

---

### Checkpoint 2.2: Implement JWT Authentication
**What to do:**
- Generate Auth module: `nest g module auth && nest g service auth && nest g controller auth`
- Create Auth DTOs:
  - `LoginDto` (email, password)
  - `AuthResponseDto` (accessToken, user)
- Implement JWT strategy using Passport
- Create `JwtAuthGuard` for protecting routes
- Implement `AuthService`:
  - `validateUser(email, password)` - verify credentials
  - `login(user)` - generate JWT token
- Implement `AuthController`:
  - `POST /auth/login` endpoint

**Verification:**
1. Start server: `npm run start:dev`
2. Test login with existing user:
   ```bash
   curl -X POST http://localhost:3001/auth/login \
     -H "Content-Type: application/json" \
     -d '{"email":"test@example.com","password":"password123"}'
   ```
3. Should receive JWT token and user data
4. Copy the token and test protected endpoint (create a test endpoint):
   ```bash
   curl http://localhost:3001/auth/profile \
     -H "Authorization: Bearer YOUR_TOKEN_HERE"
   ```
5. Should receive user profile data
6. Test with invalid credentials - should return 401 Unauthorized
7. Test with invalid token - should return 401 Unauthorized

**Success Criteria:**
- ✅ Login returns JWT token for valid credentials
- ✅ Login rejects invalid credentials (401)
- ✅ JWT token can be verified
- ✅ Protected routes require valid token
- ✅ Invalid/missing token returns 401

---

## Phase 3: Positions Module (GET & POST only)

### Checkpoint 3.1: Create Positions Module Structure
**What to do:**
- Generate module: `nest g module positions && nest g service positions && nest g controller positions`
- Create Position DTOs:
  - `CreatePositionDto` (ticker, assetType, exchange, entryDate, exitDate?, initialStopLoss?, currentStopLoss?, tags[], remarks?)
  - `PositionResponseDto` (all fields from DB)
  - `PaginatedPositionsDto` (data[], pagination{page, pageSize, totalItems, totalPages})
- Create Position entity/interface matching Prisma schema

**Verification:**
1. Run `npm run build` - should compile without errors
2. Check that module is imported in `app.module.ts`
3. No runtime errors when starting server

**Success Criteria:**
- ✅ Module structure created
- ✅ DTOs defined with class-validator decorators
- ✅ Project compiles successfully

---

### Checkpoint 3.2: Implement GET Positions Endpoint
**What to do:**
- Implement `PositionsService.findAll(userId, page, pageSize, search?)`:
  - Query positions for authenticated user
  - Apply search filter (ticker, remarks)
  - Sort by createdAt DESC
  - Implement pagination
  - Return paginated response
- Implement `PositionsController.findAll()`:
  - Apply `@UseGuards(JwtAuthGuard)`
  - Extract user from request
  - Accept query params: page, pageSize, search
  - Return paginated positions

**Verification:**
1. Start server: `npm run start:dev`
2. Login to get JWT token
3. Test GET positions (empty initially):
   ```bash
   curl http://localhost:3001/positions?page=1&pageSize=50 \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
4. Should return:
   ```json
   {
     "data": [],
     "pagination": {
       "page": 1,
       "pageSize": 50,
       "totalItems": 0,
       "totalPages": 0
     }
   }
   ```
5. Test without auth token - should return 401
6. Test with invalid token - should return 401

**Success Criteria:**
- ✅ GET /positions returns paginated response
- ✅ Requires authentication (401 without token)
- ✅ Returns empty array when no positions exist
- ✅ Pagination structure is correct

---

### Checkpoint 3.3: Implement POST Position Endpoint
**What to do:**
- Implement `PositionsService.create(userId, createPositionDto)`:
  - Validate DTO
  - Create position in database
  - Return created position
- Implement `PositionsController.create()`:
  - Apply `@UseGuards(JwtAuthGuard)`
  - Extract user from request
  - Accept CreatePositionDto in body
  - Return created position

**Verification:**
1. Start server and login to get token
2. Test creating a position:
   ```bash
   curl -X POST http://localhost:3001/positions \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "ticker": "AAPL",
       "assetType": "STOCK",
       "exchange": "NASDAQ",
       "entryDate": "2024-01-15T10:30:00Z",
       "initialStopLoss": 150.00,
       "currentStopLoss": 155.00,
       "tags": [],
       "remarks": "Tech position"
     }'
   ```
3. Should return created position with generated ID
4. Test GET positions again - should now return 1 position
5. Test creating another position with different ticker
6. Test GET positions - should return 2 positions, sorted by createdAt DESC
7. Test validation - send invalid data (missing required fields):
   ```bash
   curl -X POST http://localhost:3001/positions \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"ticker": "AAPL"}'
   ```
8. Should return 400 Bad Request with validation errors

**Success Criteria:**
- ✅ POST /positions creates position successfully
- ✅ Requires authentication
- ✅ Returns created position with ID and timestamps
- ✅ Position appears in GET /positions
- ✅ Validation works (rejects invalid data)
- ✅ Multiple positions can be created

---

### Checkpoint 3.4: Test Positions with Search & Pagination
**What to do:**
- Create 10+ test positions with various tickers and remarks
- Test pagination and search functionality

**Verification:**
1. Create multiple positions using POST endpoint (vary tickers: AAPL, GOOGL, MSFT, TSLA, etc.)
2. Test pagination:
   ```bash
   # Get first page (5 items)
   curl "http://localhost:3001/positions?page=1&pageSize=5" \
     -H "Authorization: Bearer YOUR_TOKEN"
   
   # Get second page
   curl "http://localhost:3001/positions?page=2&pageSize=5" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
3. Verify pagination metadata is correct (totalItems, totalPages)
4. Test search by ticker:
   ```bash
   curl "http://localhost:3001/positions?search=AAPL" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
5. Should return only positions matching "AAPL"
6. Test search by remarks:
   ```bash
   curl "http://localhost:3001/positions?search=tech" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
7. Should return positions with "tech" in remarks

**Success Criteria:**
- ✅ Pagination works correctly across multiple pages
- ✅ Search filters by ticker (case-insensitive)
- ✅ Search filters by remarks (case-insensitive)
- ✅ Pagination metadata is accurate
- ✅ Results are sorted by createdAt DESC

---

## Phase 4: Transactions Module (GET & POST only)

### Checkpoint 4.1: Create Transactions Module Structure
**What to do:**
- Generate module: `nest g module transactions && nest g service transactions && nest g controller transactions`
- Create Transaction DTOs:
  - `CreateTransactionDto` (type, ticker, assetType, date, units?, price?, fees, amount, remarks?, tags[], positionId)
  - `TransactionResponseDto` (all fields from DB)
  - `PaginatedTransactionsDto` (data[], pagination)
- Create Transaction entity/interface matching Prisma schema
- Add validation decorators to DTOs

**Verification:**
1. Run `npm run build` - should compile without errors
2. Check module imports in `app.module.ts`
3. No runtime errors when starting server

**Success Criteria:**
- ✅ Module structure created
- ✅ DTOs defined with proper validation
- ✅ Project compiles successfully

---

### Checkpoint 4.2: Implement GET Transactions Endpoint
**What to do:**
- Implement `TransactionsService.findAll(userId, page, pageSize, search?)`:
  - Query transactions for authenticated user
  - Apply search filter (ticker, type, remarks)
  - Sort by createdAt DESC
  - Implement pagination
  - Return paginated response
- Implement `TransactionsController.findAll()`:
  - Apply `@UseGuards(JwtAuthGuard)`
  - Extract user from request
  - Accept query params: page, pageSize, search
  - Return paginated transactions

**Verification:**
1. Start server and login to get token
2. Test GET transactions (empty initially):
   ```bash
   curl "http://localhost:3001/transactions?page=1&pageSize=50" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
3. Should return empty paginated response
4. Test without auth - should return 401
5. Test with invalid token - should return 401

**Success Criteria:**
- ✅ GET /transactions returns paginated response
- ✅ Requires authentication
- ✅ Returns empty array when no transactions exist
- ✅ Pagination structure is correct

---

### Checkpoint 4.3: Implement POST Transaction Endpoint
**What to do:**
- Implement `TransactionsService.create(userId, createTransactionDto)`:
  - Validate DTO
  - Verify positionId exists and belongs to user
  - Create transaction in database
  - Return created transaction
- Implement `TransactionsController.create()`:
  - Apply `@UseGuards(JwtAuthGuard)`
  - Extract user from request
  - Accept CreateTransactionDto in body
  - Return created transaction

**Verification:**
1. Start server and login
2. Get a position ID from GET /positions
3. Test creating a BUY transaction:
   ```bash
   curl -X POST http://localhost:3001/transactions \
     -H "Authorization: Bearer YOUR_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{
       "type": "BUY",
       "ticker": "AAPL",
       "assetType": "STOCK",
       "date": "2024-01-15T10:30:00Z",
       "units": 10,
       "price": 150.50,
       "fees": 1.99,
       "amount": 0,
       "remarks": "Initial purchase",
       "tags": [],
       "positionId": "YOUR_POSITION_ID"
     }'
   ```
4. Should return created transaction with ID
5. Test GET transactions - should return 1 transaction
6. Create a SELL transaction for same position
7. Create a DIVIDEND transaction
8. Test GET transactions - should return 3 transactions, sorted by createdAt DESC
9. Test validation - missing required fields should return 400
10. Test with invalid positionId - should return 404 or 400

**Success Criteria:**
- ✅ POST /transactions creates transaction successfully
- ✅ Requires authentication
- ✅ Returns created transaction with ID
- ✅ Transaction appears in GET /transactions
- ✅ Validation works for all transaction types
- ✅ Invalid positionId is rejected
- ✅ Multiple transaction types work (BUY, SELL, DIVIDEND, OTHERS)

---

### Checkpoint 4.4: Test Transactions with Search & Pagination
**What to do:**
- Create 15+ test transactions across multiple positions
- Test pagination and search functionality

**Verification:**
1. Create multiple transactions (BUY, SELL, DIVIDEND) for different positions
2. Test pagination:
   ```bash
   # First page
   curl "http://localhost:3001/transactions?page=1&pageSize=10" \
     -H "Authorization: Bearer YOUR_TOKEN"
   
   # Second page
   curl "http://localhost:3001/transactions?page=2&pageSize=10" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
3. Verify pagination metadata
4. Test search by ticker:
   ```bash
   curl "http://localhost:3001/transactions?search=AAPL" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
5. Test search by type:
   ```bash
   curl "http://localhost:3001/transactions?search=BUY" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```
6. Test search by remarks:
   ```bash
   curl "http://localhost:3001/transactions?search=initial" \
     -H "Authorization: Bearer YOUR_TOKEN"
   ```

**Success Criteria:**
- ✅ Pagination works correctly
- ✅ Search filters by ticker (case-insensitive)
- ✅ Search filters by type (case-insensitive)
- ✅ Search filters by remarks (case-insensitive)
- ✅ Results are sorted by createdAt DESC
- ✅ Pagination metadata is accurate

---

## Phase 5: Documentation & Cleanup

### Checkpoint 5.1: Add API Documentation with Swagger
**What to do:**
- Install Swagger: `npm install @nestjs/swagger`
- Configure Swagger in `main.ts`
- Add Swagger decorators to all DTOs and controllers
- Generate API documentation

**Verification:**
1. Start backend server
2. Visit `http://localhost:3001/api` (or configured Swagger path)
3. Should see interactive API documentation
4. Verify all endpoints are documented:
   - POST /auth/login
   - POST /users/signup
   - GET /positions
   - POST /positions
   - GET /transactions
   - POST /transactions
5. Test endpoints directly from Swagger UI
6. Verify authentication works in Swagger (add Bearer token)

**Success Criteria:**
- ✅ Swagger UI is accessible
- ✅ All endpoints are documented
- ✅ Request/response schemas are visible
- ✅ Authentication can be configured in Swagger
- ✅ Endpoints can be tested from Swagger UI

---

### Checkpoint 5.2: Create Migration Summary Document
**What to do:**
- Document what has been migrated
- Document what remains to be migrated
- Create README for backend project
- Document environment setup
- Document testing procedures

**Verification:**
1. Review all created documentation
2. Ensure setup instructions are clear
3. Test setup instructions on a fresh clone (if possible)

**Success Criteria:**
- ✅ README.md exists in backend directory
- ✅ Environment variables documented
- ✅ Setup instructions are clear
- ✅ Migration status is documented
- ✅ Testing procedures documented

---

## Phase 6: Integration & Frontend Connection

### Checkpoint 6.1: Update Frontend API Configuration ✅ COMPLETED
**What to do:**
- Update `frontend/utils/api.ts`:
  - Change `API_BASE` to point to new NestJS backend: `http://localhost:3001`
  - Update login/signup endpoints to match new backend
  - Update positions GET/POST endpoints
  - Update transactions GET/POST endpoints
- Keep other endpoints pointing to Supabase for now (they'll be migrated later)

**Verification:**
1. Start NestJS backend: `cd backend && npm run start:dev`
2. Start frontend: `cd .. && npm run dev`
3. Open browser to frontend URL
4. Test signup flow - create new user
5. Test login flow - login with created user
6. Navigate to positions page
7. Create a new position using the UI
8. Verify position appears in the list
9. Create a transaction for the position
10. Verify transaction appears in the list
11. Test pagination in UI (if you have 50+ items)
12. Test search functionality in UI

**Success Criteria:**
- ✅ Frontend connects to NestJS backend
- ✅ Signup works from UI
- ✅ Login works from UI and stores token
- ✅ Positions CRUD works from UI
- ✅ Transactions CRUD works from UI
- ✅ Authentication errors are handled properly
- ✅ No console errors in browser

**Completed Changes:**
- ✅ Updated `frontend/utils/api.ts` with dual API base URLs (NestJS + Supabase)
- ✅ Migrated auth endpoints (signup, login) to NestJS
- ✅ Migrated positions GET/POST to NestJS
- ✅ Migrated transactions GET/POST to NestJS
- ✅ Updated `frontend/components/LoginPage.tsx` to use new API
- ✅ Updated `frontend/App.tsx` for localStorage-based session management
- ✅ Added CORS configuration to `backend/src/main.ts`
- ✅ Created `CHECKPOINT_6.1_SUMMARY.md` with detailed documentation

**Date Completed:** 2025-12-15

---

### Checkpoint 6.2: End-to-End User Flow Test
**What to do:**
- Perform complete user journey from signup to data entry

**Verification:**
1. Clear browser storage/cookies
2. Start both backend and frontend
3. **Signup Flow:**
   - Go to signup page
   - Create new account
   - Verify successful signup and redirect
4. **Login Flow:**
   - Login with new account
   - Verify redirect to dashboard
5. **Create Positions:**
   - Create 3 different positions (AAPL, GOOGL, MSFT)
   - Verify each appears in positions list
   - Verify pagination if applicable
6. **Create Transactions:**
   - For AAPL: Create BUY transaction
   - For AAPL: Create SELL transaction
   - For GOOGL: Create BUY transaction
   - For MSFT: Create DIVIDEND transaction
   - Verify all appear in transactions list
7. **Search & Filter:**
   - Search positions by ticker
   - Search transactions by type
   - Verify results are correct
8. **Logout & Login:**
   - Logout
   - Login again
   - Verify data persists (positions and transactions still there)

**Success Criteria:**
- ✅ Complete user flow works without errors
- ✅ Data persists across sessions
- ✅ UI updates correctly after operations
- ✅ Search and pagination work in UI
- ✅ Authentication flow is smooth
- ✅ No data loss or corruption

---

## Summary of Completed Migration

### ✅ Migrated Endpoints:
- `POST /auth/login` - JWT authentication
- `POST /users/signup` - User registration
- `GET /positions` - List positions (paginated, searchable)
- `POST /positions` - Create position
- `GET /transactions` - List transactions (paginated, searchable)
- `POST /transactions` - Create transaction

### ✅ Migrated Features:
- JWT-based authentication
- User management with password hashing
- Positions CRUD (GET/POST)
- Transactions CRUD (GET/POST)
- Pagination support
- Search/filter support
- Request validation
- MongoDB integration with Prisma

### ✅ Infrastructure:
- NestJS 11 with Fastify
- MongoDB with Prisma ORM
- JWT authentication with Passport
- Class-validator for DTOs
- Swagger API documentation
- Environment configuration

---

## Remaining Work (Future Phases)

### To Be Migrated Later:
1. **Positions Module - Remaining Operations:**
   - PUT /positions/:id - Update position
   - DELETE /positions/:id - Delete position
   - POST /positions/bulk-delete - Bulk delete positions

2. **Transactions Module - Remaining Operations:**
   - PUT /transactions/:id - Update transaction
   - DELETE /transactions/:id - Delete transaction
   - POST /transactions/bulk-delete - Bulk delete transactions

3. **Tags Module:**
   - GET /tags - List all tags
   - POST /tags - Create tag
   - PUT /tags/:id - Update tag
   - DELETE /tags/:id - Delete tag

4. **Cashflows Module:**
   - Full CRUD operations
   - Recurring cashflows management
   - Regenerate recurring cashflows

5. **FX Conversions Module:**
   - Full CRUD operations
   - Recurring FX conversions management
   - Regenerate recurring FX conversions

6. **User Settings Module:**
   - GET /user/settings - Get user settings
   - PUT /user/settings - Update user settings

7. **Market Data Module:**
   - GET /market/price/:ticker/:assetType - Get current price
   - POST /market/batch - Get batch prices
   - GET /market/benchmark/:symbol - Get benchmark data

8. **Position Metadata (Legacy):**
   - GET /position-tags - Get position tags mapping
   - PUT /position-tags/:ticker - Update position tags
   - GET /positions-metadata - Get positions metadata
   - PUT /positions-metadata/:ticker - Update position metadata

9. **Testing Infrastructure:**
   - Unit tests for services
   - Integration tests for controllers
   - E2E tests for complete flows
   - Test database setup

10. **Production Readiness:**
    - Error handling middleware
    - Logging infrastructure
    - Rate limiting
    - CORS configuration
    - Security headers
    - Docker containerization
    - CI/CD pipeline
    - Production database setup
    - Environment-specific configs

11. **Performance Optimizations:**
    - Database indexing
    - Query optimization
    - Caching strategy
    - Connection pooling

---

## Notes for AI Assistance

When working with AI on this migration:

1. **Work checkpoint by checkpoint** - Complete and verify each checkpoint before moving to the next
2. **Always verify** - Run the verification steps and confirm success criteria before proceeding
3. **Keep scope small** - Each checkpoint should be completable in one AI interaction
4. **Test frequently** - Use curl/Postman to test endpoints immediately after implementation
5. **Check the database** - Verify data is being stored correctly in MongoDB
6. **Monitor logs** - Watch server logs for errors during testing
7. **Reference existing code** - Look at the Supabase edge function code in `src/supabase/functions/server/index.tsx` for business logic
8. **Reference types** - Use `frontend/types/index.ts` for data structures
9. **Don't skip validation** - Always add class-validator decorators to DTOs
10. **Handle errors properly** - Return appropriate HTTP status codes

---

## Quick Reference Commands

### Start Backend:
```bash
cd backend
npm run start:dev
```

### Start Frontend:
```bash
npm run dev
```

### Start MongoDB (Docker):
```bash
docker start mongodb
```

### Access MongoDB Shell:
```bash
docker exec -it mongodb mongosh
use r_trading_journal
```

### Prisma Commands:
```bash
npx prisma generate        # Generate Prisma client
npx prisma db push         # Push schema to database
npx prisma studio          # Open Prisma Studio GUI
```

### Test Endpoints:
```bash
# Login
curl -X POST http://localhost:3001/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"password123"}'

# Get Positions
curl "http://localhost:3001/positions?page=1&pageSize=50" \
  -H "Authorization: Bearer YOUR_TOKEN"

# Create Position
curl -X POST http://localhost:3001/positions \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"ticker":"AAPL","assetType":"STOCK","exchange":"NASDAQ","entryDate":"2024-01-15T10:30:00Z","tags":[],"remarks":"Test"}'
```

---

**Last Updated:** 2024-11-25
**Status:** Ready for Phase 1 - Project Setup

