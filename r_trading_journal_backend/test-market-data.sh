#!/bin/bash
# test-market-data.sh - Test market data endpoints

API_BASE="http://localhost:3001"

echo "========================================"
echo "Market Data API Tests"
echo "========================================"
echo ""

echo "1. Testing stock ticker (GET /market/ticker/stock/AAPL)..."
echo "---"
curl -s "$API_BASE/market/ticker/stock/AAPL" | jq .
echo ""

echo "2. Testing crypto ticker (GET /market/ticker/crypto/BTC)..."
echo "---"
curl -s "$API_BASE/market/ticker/crypto/BTC" | jq .
echo ""

echo "3. Testing batch prices (POST /market/batch)..."
echo "---"
curl -s -X POST "$API_BASE/market/batch" \
  -H "Content-Type: application/json" \
  -d '{"tickers":[{"assetType":"STOCK","ticker":"AAPL"},{"assetType":"STOCK","ticker":"MSFT"},{"assetType":"CRYPTO","ticker":"BTC"}]}' | jq .
echo ""

echo "4. Testing benchmark data (GET /market/benchmark/SPY)..."
echo "---"
curl -s "$API_BASE/market/benchmark/SPY?startDate=2025-01-01&endDate=2025-06-01" | jq .
echo ""

echo "========================================"
echo "Tests Complete!"
echo "========================================"
echo ""
echo "Note: If you see 'Alpha Vantage API key not configured' errors,"
echo "update ALPHA_VANTAGE_API_KEY in backend/.env with a valid key."
echo "Get a free key at: https://www.alphavantage.co/support/#api-key"
