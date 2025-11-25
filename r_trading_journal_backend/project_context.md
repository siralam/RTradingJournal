# Context
This is a project downloaded from Figma Make after prototyping. The prototype contains both frontend code (React) and backend code (Supabase edge functions).
The project should now be split into 2 repositories: Frontend and backend.
This is the backend repository.
Our goal is to migrate our backend from Supbase to using NodeJS tech stack.
The code for frontend is still located under frontend_ref/ to make reference to, until we migrated all backend codes from Supbase to NodeJs successfully.

# About the app
This is a Trading Journal App. User can record their positions, transactions, cashflows, FX conversions.

## Key features
- User can select multiple major currency
- User can add tags to any item
- Each position contains:
    - Asset type
    - Symbol
    - currency
    - Exchange
    - Create date time
    - tags
    - Stop loss price (optional)
    - Remarks
- Each transaction contains:
    - Belongs to which position
    - quantity
    - price
    - date time
    - trasaction cost
    - tags
    - remarks
- User can create recurring transactions (not having this yet in frontend prototype)
- Each cashflow contains
    - cashflow type (deposit, withdrawal, profit, loss)
    - currency
    - amount
    - remarks
    - tags
- User can create recurring cashflows
- Each FX conversion contains
    - Date time
    - From {amount} {currency} to {amount} {currency}
    - transaction cost
    - remarks
    - tags
- User can create recurring FX conversions
- User can view different metrics such as PNL and performance comparison against major benchmarks (e.g. SPY, QQQ)


# Tech Stack Goal
NestJS 11 + TypeScript + Fastify + MongoDB (Prisma)  
Architecture: Modular, DI-heavy, class-validator DTOs, ValidationPipe, Passport-JWT, Swagger, Jest, Docker Compose

# Additional notes
- To be added (replace this line with the first item)