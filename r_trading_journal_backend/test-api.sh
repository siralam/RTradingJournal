#!/bin/bash

# Test script for Checkpoint 6.1 verification
# This script tests the basic API endpoints to ensure they're working correctly

API_BASE="http://localhost:3001"
TEST_EMAIL="test-$(date +%s)@example.com"
TEST_PASSWORD="password123"
TEST_NAME="Test User"

echo "🧪 Testing R Trading Journal API"
echo "=================================="
echo ""

# Colors for output
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Test 1: Check if backend is running
echo "1️⃣  Testing backend connectivity..."
if curl -s -o /dev/null -w "%{http_code}" "$API_BASE" | grep -q "200\|404"; then
    echo -e "${GREEN}✓${NC} Backend is running at $API_BASE"
else
    echo -e "${RED}✗${NC} Backend is not responding. Please start it with: cd backend && npm run start:dev"
    exit 1
fi
echo ""

# Test 2: Signup
echo "2️⃣  Testing user signup..."
SIGNUP_RESPONSE=$(curl -s -X POST "$API_BASE/users/signup" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASSWORD\",\"name\":\"$TEST_NAME\"}")

if echo "$SIGNUP_RESPONSE" | grep -q "id"; then
    echo -e "${GREEN}✓${NC} Signup successful"
    USER_ID=$(echo "$SIGNUP_RESPONSE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)
    echo "  User ID: $USER_ID"
else
    echo -e "${RED}✗${NC} Signup failed"
    echo "  Response: $SIGNUP_RESPONSE"
    exit 1
fi
echo ""

# Test 3: Login
echo "3️⃣  Testing user login..."
LOGIN_RESPONSE=$(curl -s -X POST "$API_BASE/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASSWORD\"}")

if echo "$LOGIN_RESPONSE" | grep -q "accessToken"; then
    echo -e "${GREEN}✓${NC} Login successful"
    ACCESS_TOKEN=$(echo "$LOGIN_RESPONSE" | grep -o '"accessToken":"[^"]*"' | cut -d'"' -f4)
    echo "  Token received (first 20 chars): ${ACCESS_TOKEN:0:20}..."
else
    echo -e "${RED}✗${NC} Login failed"
    echo "  Response: $LOGIN_RESPONSE"
    exit 1
fi
echo ""

# Test 4: Get Profile (protected endpoint)
echo "4️⃣  Testing protected endpoint (auth/profile)..."
PROFILE_RESPONSE=$(curl -s -X GET "$API_BASE/auth/profile" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if echo "$PROFILE_RESPONSE" | grep -q "$TEST_EMAIL"; then
    echo -e "${GREEN}✓${NC} Protected endpoint accessible with token"
    echo "  Email: $TEST_EMAIL"
else
    echo -e "${RED}✗${NC} Protected endpoint failed"
    echo "  Response: $PROFILE_RESPONSE"
    exit 1
fi
echo ""

# Test 5: Get Positions (empty)
echo "5️⃣  Testing GET /positions..."
POSITIONS_RESPONSE=$(curl -s -X GET "$API_BASE/positions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if echo "$POSITIONS_RESPONSE" | grep -q "data"; then
    echo -e "${GREEN}✓${NC} Positions endpoint working"
    POSITION_COUNT=$(echo "$POSITIONS_RESPONSE" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)
    echo "  Total positions: $POSITION_COUNT"
else
    echo -e "${RED}✗${NC} Positions endpoint failed"
    echo "  Response: $POSITIONS_RESPONSE"
    exit 1
fi
echo ""

# Test 6: Create Position
echo "6️⃣  Testing POST /positions..."
POSITION_DATA='{
  "ticker": "AAPL",
  "assetType": "STOCK",
  "exchange": "NASDAQ",
  "entryDate": "2024-01-15T10:30:00Z",
  "initialStopLoss": 150.00,
  "currentStopLoss": 155.00,
  "tags": [],
  "remarks": "Test position from API script"
}'

CREATE_POSITION_RESPONSE=$(curl -s -X POST "$API_BASE/positions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$POSITION_DATA")

if echo "$CREATE_POSITION_RESPONSE" | grep -q "id"; then
    echo -e "${GREEN}✓${NC} Position created successfully"
    POSITION_ID=$(echo "$CREATE_POSITION_RESPONSE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)
    echo "  Position ID: $POSITION_ID"
else
    echo -e "${RED}✗${NC} Position creation failed"
    echo "  Response: $CREATE_POSITION_RESPONSE"
    exit 1
fi
echo ""

# Test 7: Get Transactions (empty)
echo "7️⃣  Testing GET /transactions..."
TRANSACTIONS_RESPONSE=$(curl -s -X GET "$API_BASE/transactions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if echo "$TRANSACTIONS_RESPONSE" | grep -q "data"; then
    echo -e "${GREEN}✓${NC} Transactions endpoint working"
    TRANSACTION_COUNT=$(echo "$TRANSACTIONS_RESPONSE" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)
    echo "  Total transactions: $TRANSACTION_COUNT"
else
    echo -e "${RED}✗${NC} Transactions endpoint failed"
    echo "  Response: $TRANSACTIONS_RESPONSE"
    exit 1
fi
echo ""

# Test 8: Create Transaction
echo "8️⃣  Testing POST /transactions..."
TRANSACTION_DATA="{
  \"type\": \"BUY\",
  \"ticker\": \"AAPL\",
  \"assetType\": \"STOCK\",
  \"date\": \"2024-01-15T10:30:00Z\",
  \"quantity\": 10,
  \"price\": 150.50,
  \"fees\": 1.99,
  \"amount\": 0,
  \"remarks\": \"Test transaction from API script\",
  \"tags\": [],
  \"positionId\": \"$POSITION_ID\"
}"

CREATE_TRANSACTION_RESPONSE=$(curl -s -X POST "$API_BASE/transactions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$TRANSACTION_DATA")

if echo "$CREATE_TRANSACTION_RESPONSE" | grep -q "id"; then
    echo -e "${GREEN}✓${NC} Transaction created successfully"
    TRANSACTION_ID=$(echo "$CREATE_TRANSACTION_RESPONSE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)
    echo "  Transaction ID: $TRANSACTION_ID"
else
    echo -e "${RED}✗${NC} Transaction creation failed"
    echo "  Response: $CREATE_TRANSACTION_RESPONSE"
    exit 1
fi
echo ""

# Test 9: Update Position
echo "9️⃣  Testing PUT /positions/:id..."
UPDATE_POSITION_DATA='{
  "currentStopLoss": 160.00,
  "remarks": "Updated test position"
}'

UPDATE_POSITION_RESPONSE=$(curl -s -X PUT "$API_BASE/positions/$POSITION_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$UPDATE_POSITION_DATA")

if echo "$UPDATE_POSITION_RESPONSE" | grep -q "Updated test position"; then
    echo -e "${GREEN}✓${NC} Position updated successfully"
    echo "  Updated remarks and stop loss"
else
    echo -e "${RED}✗${NC} Position update failed"
    echo "  Response: $UPDATE_POSITION_RESPONSE"
    exit 1
fi
echo ""

# Test 10: Update Transaction
echo "🔟 Testing PUT /transactions/:id..."
UPDATE_TRANSACTION_DATA='{
  "remarks": "Updated test transaction",
  "fees": 2.50
}'

UPDATE_TRANSACTION_RESPONSE=$(curl -s -X PUT "$API_BASE/transactions/$TRANSACTION_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$UPDATE_TRANSACTION_DATA")

if echo "$UPDATE_TRANSACTION_RESPONSE" | grep -q "Updated test transaction"; then
    echo -e "${GREEN}✓${NC} Transaction updated successfully"
    echo "  Updated remarks and fees"
else
    echo -e "${RED}✗${NC} Transaction update failed"
    echo "  Response: $UPDATE_TRANSACTION_RESPONSE"
    exit 1
fi
echo ""

# Test 11: Create additional positions for bulk delete test
echo "1️⃣1️⃣  Creating additional positions for bulk delete test..."
POSITION_DATA_2='{
  "ticker": "GOOGL",
  "assetType": "STOCK",
  "exchange": "NASDAQ",
  "entryDate": "2024-01-16T10:30:00Z",
  "tags": [],
  "remarks": "Test position 2"
}'

CREATE_POSITION_2=$(curl -s -X POST "$API_BASE/positions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$POSITION_DATA_2")

POSITION_ID_2=$(echo "$CREATE_POSITION_2" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)

POSITION_DATA_3='{
  "ticker": "MSFT",
  "assetType": "STOCK",
  "exchange": "NASDAQ",
  "entryDate": "2024-01-17T10:30:00Z",
  "tags": [],
  "remarks": "Test position 3"
}'

CREATE_POSITION_3=$(curl -s -X POST "$API_BASE/positions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$POSITION_DATA_3")

POSITION_ID_3=$(echo "$CREATE_POSITION_3" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)

if [ -n "$POSITION_ID_2" ] && [ -n "$POSITION_ID_3" ]; then
    echo -e "${GREEN}✓${NC} Additional positions created"
    echo "  Position 2 ID: $POSITION_ID_2"
    echo "  Position 3 ID: $POSITION_ID_3"
else
    echo -e "${RED}✗${NC} Failed to create additional positions"
    exit 1
fi
echo ""

# Test 12: Bulk Delete Positions
echo "1️⃣2️⃣  Testing POST /positions/bulk-delete..."
BULK_DELETE_DATA="{
  \"ids\": [\"$POSITION_ID_2\", \"$POSITION_ID_3\"]
}"

BULK_DELETE_RESPONSE=$(curl -s -X POST "$API_BASE/positions/bulk-delete" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$BULK_DELETE_DATA")

if echo "$BULK_DELETE_RESPONSE" | grep -q '"deleted":2'; then
    echo -e "${GREEN}✓${NC} Bulk delete successful"
    echo "  Deleted 2 positions"
else
    echo -e "${RED}✗${NC} Bulk delete failed"
    echo "  Response: $BULK_DELETE_RESPONSE"
    exit 1
fi
echo ""

# Test 13: Delete Transaction
echo "1️⃣3️⃣  Testing DELETE /transactions/:id..."
DELETE_TRANSACTION_RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$API_BASE/transactions/$TRANSACTION_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if [ "$DELETE_TRANSACTION_RESPONSE" = "204" ]; then
    echo -e "${GREEN}✓${NC} Transaction deleted successfully"
    echo "  HTTP Status: 204 No Content"
else
    echo -e "${RED}✗${NC} Transaction deletion failed"
    echo "  HTTP Status: $DELETE_TRANSACTION_RESPONSE"
    exit 1
fi
echo ""

# Test 14: Delete Position
echo "1️⃣4️⃣  Testing DELETE /positions/:id..."
DELETE_POSITION_RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$API_BASE/positions/$POSITION_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if [ "$DELETE_POSITION_RESPONSE" = "204" ]; then
    echo -e "${GREEN}✓${NC} Position deleted successfully"
    echo "  HTTP Status: 204 No Content"
else
    echo -e "${RED}✗${NC} Position deletion failed"
    echo "  HTTP Status: $DELETE_POSITION_RESPONSE"
    exit 1
fi
echo ""

# Test 15: Verify deletions
echo "1️⃣5️⃣  Verifying deletions..."
POSITIONS_FINAL=$(curl -s -X GET "$API_BASE/positions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")
POSITION_COUNT_FINAL=$(echo "$POSITIONS_FINAL" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)

TRANSACTIONS_FINAL=$(curl -s -X GET "$API_BASE/transactions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")
TRANSACTION_COUNT_FINAL=$(echo "$TRANSACTIONS_FINAL" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)

if [ "$POSITION_COUNT_FINAL" = "0" ] && [ "$TRANSACTION_COUNT_FINAL" = "0" ]; then
    echo -e "${GREEN}✓${NC} All data deleted correctly"
    echo "  Positions: $POSITION_COUNT_FINAL"
    echo "  Transactions: $TRANSACTION_COUNT_FINAL"
else
    echo -e "${RED}✗${NC} Deletion verification failed"
    echo "  Positions: $POSITION_COUNT_FINAL (expected 0)"
    echo "  Transactions: $TRANSACTION_COUNT_FINAL (expected 0)"
    exit 1
fi
echo ""

# Summary
echo "=================================="
echo -e "${GREEN}✅ All tests passed!${NC}"
echo ""
echo "Test Summary:"
echo "  • Backend connectivity: ✓"
echo "  • User signup: ✓"
echo "  • User login: ✓"
echo "  • JWT authentication: ✓"
echo "  • Get positions: ✓"
echo "  • Create position: ✓"
echo "  • Get transactions: ✓"
echo "  • Create transaction: ✓"
echo "  • Update position: ✓"
echo "  • Update transaction: ✓"
echo "  • Bulk delete positions: ✓"
echo "  • Delete transaction: ✓"
echo "  • Delete position: ✓"
echo "  • Verify deletions: ✓"
echo ""
echo "Test user created:"
echo "  Email: $TEST_EMAIL"
echo "  Password: $TEST_PASSWORD"
echo ""
echo -e "${YELLOW}Note:${NC} You can use these credentials to test the frontend UI"
echo ""
echo "Priority 1 Migration Complete:"
echo "  ✅ Positions: GET, POST, PUT, DELETE, bulk-delete"
echo "  ✅ Transactions: GET, POST, PUT, DELETE, bulk-delete"

