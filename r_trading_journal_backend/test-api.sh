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
  \"units\": 10,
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

# Test 9: Verify data persistence
echo "9️⃣  Testing data persistence..."
POSITIONS_AFTER=$(curl -s -X GET "$API_BASE/positions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")
POSITION_COUNT_AFTER=$(echo "$POSITIONS_AFTER" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)

TRANSACTIONS_AFTER=$(curl -s -X GET "$API_BASE/transactions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")
TRANSACTION_COUNT_AFTER=$(echo "$TRANSACTIONS_AFTER" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)

if [ "$POSITION_COUNT_AFTER" -ge 1 ] && [ "$TRANSACTION_COUNT_AFTER" -ge 1 ]; then
    echo -e "${GREEN}✓${NC} Data persisted correctly"
    echo "  Positions: $POSITION_COUNT_AFTER"
    echo "  Transactions: $TRANSACTION_COUNT_AFTER"
else
    echo -e "${RED}✗${NC} Data persistence issue"
    echo "  Positions: $POSITION_COUNT_AFTER (expected >= 1)"
    echo "  Transactions: $TRANSACTION_COUNT_AFTER (expected >= 1)"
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
echo "  • Data persistence: ✓"
echo ""
echo "Test user created:"
echo "  Email: $TEST_EMAIL"
echo "  Password: $TEST_PASSWORD"
echo ""
echo -e "${YELLOW}Note:${NC} You can use these credentials to test the frontend UI"
echo ""
echo "Next step: Proceed to Checkpoint 6.2 for end-to-end UI testing"

