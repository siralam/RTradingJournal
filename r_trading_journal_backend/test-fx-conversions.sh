#!/bin/bash

# Test script for FX Conversions endpoints (Priority 5)

API_BASE="http://localhost:3001"
TEST_EMAIL="test-fx-$(date +%s)@example.com"
TEST_PASSWORD="password123"
TEST_NAME="FX Test User"

echo "🧪 Testing FX Conversions API"
echo "=================================="
echo ""

# Colors for output
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

# Setup: Create user and login
echo "Setting up test user..."
SIGNUP_RESPONSE=$(curl -s -X POST "$API_BASE/users/signup" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASSWORD\",\"name\":\"$TEST_NAME\"}")

LOGIN_RESPONSE=$(curl -s -X POST "$API_BASE/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASSWORD\"}")

ACCESS_TOKEN=$(echo "$LOGIN_RESPONSE" | grep -o '"accessToken":"[^"]*"' | cut -d'"' -f4)

if [ -z "$ACCESS_TOKEN" ]; then
    echo -e "${RED}✗${NC} Failed to get access token"
    exit 1
fi
echo -e "${GREEN}✓${NC} Test user created and logged in"
echo ""

# Test 1: GET /fx-conversions (empty)
echo "1️⃣  Testing GET /fx-conversions..."
FX_RESPONSE=$(curl -s -X GET "$API_BASE/fx-conversions?page=1&pageSize=50" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if echo "$FX_RESPONSE" | grep -q "data"; then
    echo -e "${GREEN}✓${NC} FX conversions endpoint working"
    FX_COUNT=$(echo "$FX_RESPONSE" | grep -o '"totalItems":[0-9]*' | cut -d':' -f2)
    echo "  Total FX conversions: $FX_COUNT"
else
    echo -e "${RED}✗${NC} FX conversions endpoint failed"
    echo "  Response: $FX_RESPONSE"
    exit 1
fi
echo ""

# Test 2: POST /fx-conversions
echo "2️⃣  Testing POST /fx-conversions..."
FX_DATA='{
  "date": "2024-01-15T10:30:00Z",
  "fromCurrency": "USD",
  "fromAmount": 1000.00,
  "toCurrency": "EUR",
  "toAmount": 920.50,
  "transactionCostCurrency": "USD",
  "transactionCost": 5.00,
  "remarks": "Test FX conversion",
  "tags": []
}'

CREATE_FX_RESPONSE=$(curl -s -X POST "$API_BASE/fx-conversions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$FX_DATA")

if echo "$CREATE_FX_RESPONSE" | grep -q "id"; then
    echo -e "${GREEN}✓${NC} FX conversion created successfully"
    FX_ID=$(echo "$CREATE_FX_RESPONSE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)
    echo "  FX Conversion ID: $FX_ID"
else
    echo -e "${RED}✗${NC} FX conversion creation failed"
    echo "  Response: $CREATE_FX_RESPONSE"
    exit 1
fi
echo ""

# Test 3: PUT /fx-conversions/:id
echo "3️⃣  Testing PUT /fx-conversions/:id..."
UPDATE_FX_DATA='{
  "remarks": "Updated FX conversion",
  "transactionCost": 7.50
}'

UPDATE_FX_RESPONSE=$(curl -s -X PUT "$API_BASE/fx-conversions/$FX_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$UPDATE_FX_DATA")

if echo "$UPDATE_FX_RESPONSE" | grep -q "Updated FX conversion"; then
    echo -e "${GREEN}✓${NC} FX conversion updated successfully"
else
    echo -e "${RED}✗${NC} FX conversion update failed"
    echo "  Response: $UPDATE_FX_RESPONSE"
    exit 1
fi
echo ""

# Test 4: GET /recurring-fx-conversions (empty)
echo "4️⃣  Testing GET /recurring-fx-conversions..."
RECURRING_FX_RESPONSE=$(curl -s -X GET "$API_BASE/recurring-fx-conversions" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if echo "$RECURRING_FX_RESPONSE" | grep -q "\[\]"; then
    echo -e "${GREEN}✓${NC} Recurring FX conversions endpoint working"
    echo "  Total recurring FX conversions: 0"
else
    echo -e "${RED}✗${NC} Recurring FX conversions endpoint failed"
    echo "  Response: $RECURRING_FX_RESPONSE"
    exit 1
fi
echo ""

# Test 5: POST /recurring-fx-conversions
echo "5️⃣  Testing POST /recurring-fx-conversions..."
RECURRING_FX_DATA='{
  "fromCurrency": "USD",
  "fromAmount": 500.00,
  "toCurrency": "EUR",
  "toAmount": 460.25,
  "transactionCostCurrency": "USD",
  "transactionCost": 3.00,
  "remarks": "Monthly FX conversion",
  "tags": [],
  "frequency": "MONTHLY",
  "interval": 1,
  "startDate": "2024-01-01T00:00:00Z",
  "endType": "NEVER"
}'

CREATE_RECURRING_FX_RESPONSE=$(curl -s -X POST "$API_BASE/recurring-fx-conversions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$RECURRING_FX_DATA")

if echo "$CREATE_RECURRING_FX_RESPONSE" | grep -q "id"; then
    echo -e "${GREEN}✓${NC} Recurring FX conversion created successfully"
    RECURRING_FX_ID=$(echo "$CREATE_RECURRING_FX_RESPONSE" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)
    echo "  Recurring FX Conversion ID: $RECURRING_FX_ID"
else
    echo -e "${RED}✗${NC} Recurring FX conversion creation failed"
    echo "  Response: $CREATE_RECURRING_FX_RESPONSE"
    exit 1
fi
echo ""

# Test 6: PUT /recurring-fx-conversions/:id
echo "6️⃣  Testing PUT /recurring-fx-conversions/:id..."
UPDATE_RECURRING_FX_DATA='{
  "remarks": "Updated monthly FX conversion",
  "interval": 2
}'

UPDATE_RECURRING_FX_RESPONSE=$(curl -s -X PUT "$API_BASE/recurring-fx-conversions/$RECURRING_FX_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$UPDATE_RECURRING_FX_DATA")

if echo "$UPDATE_RECURRING_FX_RESPONSE" | grep -q "Updated monthly FX conversion"; then
    echo -e "${GREEN}✓${NC} Recurring FX conversion updated successfully"
else
    echo -e "${RED}✗${NC} Recurring FX conversion update failed"
    echo "  Response: $UPDATE_RECURRING_FX_RESPONSE"
    exit 1
fi
echo ""

# Test 7: POST /recurring-fx-conversions/regenerate
echo "7️⃣  Testing POST /recurring-fx-conversions/regenerate..."
REGENERATE_RESPONSE=$(curl -s -X POST "$API_BASE/recurring-fx-conversions/regenerate" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if echo "$REGENERATE_RESPONSE" | grep -q "generated"; then
    echo -e "${GREEN}✓${NC} Regenerate endpoint working"
    GENERATED_COUNT=$(echo "$REGENERATE_RESPONSE" | grep -o '"generated":[0-9]*' | cut -d':' -f2)
    echo "  Generated FX conversions: $GENERATED_COUNT"
else
    echo -e "${RED}✗${NC} Regenerate endpoint failed"
    echo "  Response: $REGENERATE_RESPONSE"
    exit 1
fi
echo ""

# Test 8: Create additional FX conversions for bulk delete
echo "8️⃣  Creating additional FX conversions for bulk delete test..."
FX_DATA_2='{
  "date": "2024-01-16T10:30:00Z",
  "fromCurrency": "GBP",
  "fromAmount": 800.00,
  "toCurrency": "USD",
  "toAmount": 1020.00,
  "transactionCostCurrency": "GBP",
  "transactionCost": 4.00,
  "remarks": "Test FX 2",
  "tags": []
}'

CREATE_FX_2=$(curl -s -X POST "$API_BASE/fx-conversions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$FX_DATA_2")

FX_ID_2=$(echo "$CREATE_FX_2" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)

FX_DATA_3='{
  "date": "2024-01-17T10:30:00Z",
  "fromCurrency": "JPY",
  "fromAmount": 100000.00,
  "toCurrency": "USD",
  "toAmount": 750.00,
  "transactionCostCurrency": "JPY",
  "transactionCost": 500.00,
  "remarks": "Test FX 3",
  "tags": []
}'

CREATE_FX_3=$(curl -s -X POST "$API_BASE/fx-conversions" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$FX_DATA_3")

FX_ID_3=$(echo "$CREATE_FX_3" | grep -o '"id":"[^"]*"' | cut -d'"' -f4)

if [ -n "$FX_ID_2" ] && [ -n "$FX_ID_3" ]; then
    echo -e "${GREEN}✓${NC} Additional FX conversions created"
    echo "  FX 2 ID: $FX_ID_2"
    echo "  FX 3 ID: $FX_ID_3"
else
    echo -e "${RED}✗${NC} Failed to create additional FX conversions"
    exit 1
fi
echo ""

# Test 9: POST /fx-conversions/bulk-delete
echo "9️⃣  Testing POST /fx-conversions/bulk-delete..."
BULK_DELETE_DATA="{
  \"ids\": [\"$FX_ID_2\", \"$FX_ID_3\"]
}"

BULK_DELETE_RESPONSE=$(curl -s -X POST "$API_BASE/fx-conversions/bulk-delete" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$BULK_DELETE_DATA")

if echo "$BULK_DELETE_RESPONSE" | grep -q '"deleted":2'; then
    echo -e "${GREEN}✓${NC} Bulk delete successful"
    echo "  Deleted 2 FX conversions"
else
    echo -e "${RED}✗${NC} Bulk delete failed"
    echo "  Response: $BULK_DELETE_RESPONSE"
    exit 1
fi
echo ""

# Test 10: DELETE /recurring-fx-conversions/:id
echo "🔟 Testing DELETE /recurring-fx-conversions/:id..."
DELETE_RECURRING_RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$API_BASE/recurring-fx-conversions/$RECURRING_FX_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if [ "$DELETE_RECURRING_RESPONSE" = "204" ]; then
    echo -e "${GREEN}✓${NC} Recurring FX conversion deleted successfully"
    echo "  HTTP Status: 204 No Content"
else
    echo -e "${RED}✗${NC} Recurring FX conversion deletion failed"
    echo "  HTTP Status: $DELETE_RECURRING_RESPONSE"
    exit 1
fi
echo ""

# Test 11: DELETE /fx-conversions/:id
echo "1️⃣1️⃣  Testing DELETE /fx-conversions/:id..."
DELETE_FX_RESPONSE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$API_BASE/fx-conversions/$FX_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

if [ "$DELETE_FX_RESPONSE" = "204" ]; then
    echo -e "${GREEN}✓${NC} FX conversion deleted successfully"
    echo "  HTTP Status: 204 No Content"
else
    echo -e "${RED}✗${NC} FX conversion deletion failed"
    echo "  HTTP Status: $DELETE_FX_RESPONSE"
    exit 1
fi
echo ""

# Summary
echo "=================================="
echo -e "${GREEN}✅ All FX Conversions tests passed!${NC}"
echo ""
echo "Test Summary:"
echo "  • GET /fx-conversions: ✓"
echo "  • POST /fx-conversions: ✓"
echo "  • PUT /fx-conversions/:id: ✓"
echo "  • DELETE /fx-conversions/:id: ✓"
echo "  • POST /fx-conversions/bulk-delete: ✓"
echo "  • GET /recurring-fx-conversions: ✓"
echo "  • POST /recurring-fx-conversions: ✓"
echo "  • PUT /recurring-fx-conversions/:id: ✓"
echo "  • DELETE /recurring-fx-conversions/:id: ✓"
echo "  • POST /recurring-fx-conversions/regenerate: ✓"
echo ""
echo "Priority 5 Migration Complete:"
echo "  ✅ FX Conversions: Full CRUD + bulk-delete"
echo "  ✅ Recurring FX Conversions: Full CRUD + regenerate"
echo ""
