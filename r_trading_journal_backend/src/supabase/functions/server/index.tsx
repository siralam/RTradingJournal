import { Hono } from 'npm:hono'
import { cors } from 'npm:hono/cors'
import { logger } from 'npm:hono/logger'
import { createClient } from 'jsr:@supabase/supabase-js@2'
import * as kv from './kv_store.tsx'
import * as marketData from './marketData.tsx'

const app = new Hono()

app.use('*', cors())
app.use('*', logger(console.log))

// Log environment variable status (without exposing the actual keys)
const supabaseUrl = Deno.env.get('SUPABASE_URL')
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')

// List all environment variables that start with SUPABASE
console.log('Available SUPABASE env vars:', Object.keys(Deno.env.toObject()).filter(k => k.startsWith('SUPABASE')))

console.log('Environment check:', {
  hasUrl: !!supabaseUrl,
  hasServiceRoleKey: !!serviceRoleKey,
  hasAnonKey: !!anonKey,
  urlLength: supabaseUrl?.length || 0,
  serviceKeyLength: serviceRoleKey?.length || 0,
  anonKeyLength: anonKey?.length || 0
})

if (!supabaseUrl) {
  console.error('CRITICAL: Missing SUPABASE_URL!')
}
if (!serviceRoleKey) {
  console.error('CRITICAL: Missing SUPABASE_SERVICE_ROLE_KEY!')
}

// Create client with service role key for admin operations
const supabase = createClient(
  supabaseUrl ?? '',
  serviceRoleKey ?? '',
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
)

// Also create a client with anon key for regular auth operations
const supabaseAnon = createClient(
  supabaseUrl ?? '',
  anonKey ?? '',
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
)

// Helper to verify auth
async function verifyAuth(request: Request) {
  const accessToken = request.headers.get('Authorization')?.split(' ')[1]
  if (!accessToken) {
    return null
  }
  const { data: { user }, error } = await supabase.auth.getUser(accessToken)
  if (error || !user) {
    console.log('Authorization error:', error)
    return null
  }
  return user.id
}

// Sign up route
app.post('/make-server-81051942/signup', async (c) => {
  try {
    const body = await c.req.json()
    const { email, password, name } = body
    
    console.log('Signup request received for email:', email)
    
    if (!email || !password || !name) {
      return c.json({ error: 'Email, password, and name are required' }, 400)
    }
    
    // Try admin.createUser first (requires service role key)
    console.log('Attempting admin.createUser with service role key...')
    let result = await supabase.auth.admin.createUser({
      email,
      password,
      user_metadata: { name },
      email_confirm: true
    })
    
    // If admin method fails, try regular signUp
    if (result.error) {
      console.warn('Admin createUser failed, trying regular signUp:', result.error)
      
      // Use anon client for regular signup
      result = await supabaseAnon.auth.signUp({
        email,
        password,
        options: {
          data: { name },
          emailRedirectTo: undefined
        }
      })
    }
    
    if (result.error) {
      console.error('Supabase auth error during signup:', JSON.stringify(result.error, null, 2))
      return c.json({ error: result.error.message || 'Signup failed' }, 400)
    }
    
    if (!result.data || !result.data.user) {
      console.error('No user data returned from Supabase')
      return c.json({ error: 'Failed to create user' }, 500)
    }
    
    // Initialize default user settings
    try {
      await kv.set(`user:${result.data.user.id}:settings`, {
        currency: 'USD',
        rPercentage: 1.0
      })
      console.log('User settings initialized for:', result.data.user.id)
    } catch (kvError) {
      console.error('Error initializing user settings:', kvError)
      // Don't fail signup if settings init fails
    }
    
    console.log('Signup successful for:', email)
    return c.json({ success: true, user: result.data.user })
  } catch (error) {
    console.error('Server error during signup:', error)
    return c.json({ error: `Internal server error: ${error instanceof Error ? error.message : 'Unknown error'}` }, 500)
  }
})

// Get user settings
app.get('/make-server-81051942/user/settings', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const settings = await kv.get(`user:${userId}:settings`)
    if (!settings) {
      // Return default settings
      const defaultSettings = { currency: 'USD', rPercentage: 1.0 }
      await kv.set(`user:${userId}:settings`, defaultSettings)
      return c.json(defaultSettings)
    }
    
    return c.json(settings)
  } catch (error) {
    console.log('Error fetching user settings:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update user settings
app.put('/make-server-81051942/user/settings', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const settings = await c.req.json()
    await kv.set(`user:${userId}:settings`, settings)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error updating user settings:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Get all transactions
app.get('/make-server-81051942/transactions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const page = parseInt(c.req.query('page') || '1')
    const pageSize = parseInt(c.req.query('pageSize') || '50')
    const searchQuery = c.req.query('search')?.toLowerCase().trim() || ''
    
    const allTransactions = await kv.get(`user:${userId}:transactions`) || []
    
    // Filter by search query if provided
    let filteredTransactions = allTransactions
    if (searchQuery) {
      filteredTransactions = allTransactions.filter((t: any) => {
        // Search in ticker, remarks, and type
        const ticker = (t.ticker || '').toLowerCase()
        const remarks = (t.remarks || '').toLowerCase()
        const type = (t.type || '').toLowerCase()
        
        return ticker.includes(searchQuery) || 
               remarks.includes(searchQuery) || 
               type.includes(searchQuery)
      })
    }
    
    // Sort by createdAt descending (newest first), fallback to date if createdAt doesn't exist
    const sortedTransactions = [...filteredTransactions].sort((a: any, b: any) => {
      const aTime = new Date(a.createdAt || a.date).getTime()
      const bTime = new Date(b.createdAt || b.date).getTime()
      return bTime - aTime
    })
    
    const totalItems = sortedTransactions.length
    const totalPages = Math.ceil(totalItems / pageSize)
    const startIndex = (page - 1) * pageSize
    const endIndex = startIndex + pageSize
    const paginatedTransactions = sortedTransactions.slice(startIndex, endIndex)
    
    return c.json({
      data: paginatedTransactions,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages
      }
    })
  } catch (error) {
    console.log('Error fetching transactions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Add transaction
app.post('/make-server-81051942/transactions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const transaction = await c.req.json()
    const transactions = await kv.get(`user:${userId}:transactions`) || []
    
    const newTransaction = {
      ...transaction,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString()
    }
    
    transactions.push(newTransaction)
    await kv.set(`user:${userId}:transactions`, transactions)
    
    return c.json(newTransaction)
  } catch (error) {
    console.log('Error adding transaction:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update transaction
app.put('/make-server-81051942/transactions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const transactionId = c.req.param('id')
    const updatedData = await c.req.json()
    const transactions = await kv.get(`user:${userId}:transactions`) || []
    
    const index = transactions.findIndex((t: any) => t.id === transactionId)
    if (index === -1) {
      return c.json({ error: 'Transaction not found' }, 404)
    }
    
    transactions[index] = { ...transactions[index], ...updatedData }
    await kv.set(`user:${userId}:transactions`, transactions)
    
    return c.json(transactions[index])
  } catch (error) {
    console.log('Error updating transaction:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete a transaction
app.delete('/make-server-81051942/transactions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const transactionId = c.req.param('id')
    const transactions = await kv.get(`user:${userId}:transactions`) || []
    
    const filtered = transactions.filter((t: any) => t.id !== transactionId)
    await kv.set(`user:${userId}:transactions`, filtered)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error deleting transaction:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Bulk delete transactions
app.post('/make-server-81051942/transactions/bulk-delete', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const { ids } = await c.req.json()
    
    if (!Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'Invalid request: ids must be a non-empty array' }, 400)
    }
    
    const transactions = await kv.get(`user:${userId}:transactions`) || []
    const idsSet = new Set(ids)
    
    // Filter out transactions with matching ids
    const filteredTransactions = transactions.filter((t: any) => !idsSet.has(t.id))
    
    await kv.set(`user:${userId}:transactions`, filteredTransactions)
    
    return c.json({ 
      success: true, 
      deleted: transactions.length - filteredTransactions.length,
      message: `Deleted ${transactions.length - filteredTransactions.length} transaction(s)` 
    })
  } catch (error) {
    console.log('Error bulk deleting transactions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Bulk delete positions
app.post('/make-server-81051942/positions/bulk-delete', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const { ids } = await c.req.json()
    
    if (!Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'Invalid request: ids must be a non-empty array' }, 400)
    }
    
    const positions = await kv.get(`user:${userId}:positions`) || []
    const transactions = await kv.get(`user:${userId}:transactions`) || []
    const idsSet = new Set(ids)
    
    // Get tickers from the positions to be deleted
    const tickersToDelete = positions.filter((p: any) => idsSet.has(p.id)).map((p: any) => p.ticker)
    const tickersSet = new Set(tickersToDelete)
    
    // Filter out positions with matching ids
    const filteredPositions = positions.filter((p: any) => !idsSet.has(p.id))
    
    // Filter out transactions for deleted positions
    const filteredTransactions = transactions.filter((t: any) => !tickersSet.has(t.ticker))
    
    await kv.set(`user:${userId}:positions`, filteredPositions)
    await kv.set(`user:${userId}:transactions`, filteredTransactions)
    
    return c.json({ 
      success: true, 
      deleted: positions.length - filteredPositions.length,
      message: `Deleted ${positions.length - filteredPositions.length} position(s) and associated transactions` 
    })
  } catch (error) {
    console.log('Error bulk deleting positions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Bulk delete cashflows
app.post('/make-server-81051942/cashflows/bulk-delete', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const { ids } = await c.req.json()
    
    if (!Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'Invalid request: ids must be a non-empty array' }, 400)
    }
    
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    const idsSet = new Set(ids)
    
    // Filter out cashflows with matching ids
    const filteredCashflows = cashflows.filter((cf: any) => !idsSet.has(cf.id))
    
    await kv.set(`user:${userId}:cashflows`, filteredCashflows)
    
    return c.json({ 
      success: true, 
      deleted: cashflows.length - filteredCashflows.length,
      message: `Deleted ${cashflows.length - filteredCashflows.length} cashflow(s)` 
    })
  } catch (error) {
    console.log('Error bulk deleting cashflows:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Bulk delete FX conversions
app.post('/make-server-81051942/fxconversions/bulk-delete', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const { ids } = await c.req.json()
    
    if (!Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'Invalid request: ids must be a non-empty array' }, 400)
    }
    
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    const idsSet = new Set(ids)
    
    // Filter out FX conversions with matching ids
    const filteredFXConversions = fxConversions.filter((fx: any) => !idsSet.has(fx.id))
    
    await kv.set(`user:${userId}:fx-conversions`, filteredFXConversions)
    
    return c.json({ 
      success: true, 
      deleted: fxConversions.length - filteredFXConversions.length,
      message: `Deleted ${fxConversions.length - filteredFXConversions.length} FX conversion(s)` 
    })
  } catch (error) {
    console.log('Error bulk deleting FX conversions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Get all tags
app.get('/make-server-81051942/tags', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const tags = await kv.get(`user:${userId}:tags`) || []
    return c.json(tags)
  } catch (error) {
    console.log('Error fetching tags:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Create tag
app.post('/make-server-81051942/tags', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const { name, color } = await c.req.json()
    const tags = await kv.get(`user:${userId}:tags`) || []
    
    const newTag = {
      id: crypto.randomUUID(),
      name,
      color: color || '#3b82f6',
      createdAt: new Date().toISOString()
    }
    
    tags.push(newTag)
    await kv.set(`user:${userId}:tags`, tags)
    
    return c.json(newTag)
  } catch (error) {
    console.log('Error creating tag:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update tag
app.put('/make-server-81051942/tags/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const tagId = c.req.param('id')
    const updatedData = await c.req.json()
    const tags = await kv.get(`user:${userId}:tags`) || []
    
    const index = tags.findIndex((t: any) => t.id === tagId)
    if (index === -1) {
      return c.json({ error: 'Tag not found' }, 404)
    }
    
    tags[index] = { ...tags[index], ...updatedData }
    await kv.set(`user:${userId}:tags`, tags)
    
    return c.json(tags[index])
  } catch (error) {
    console.log('Error updating tag:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete tag
app.delete('/make-server-81051942/tags/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const tagId = c.req.param('id')
    const tags = await kv.get(`user:${userId}:tags`) || []
    
    const filtered = tags.filter((t: any) => t.id !== tagId)
    await kv.set(`user:${userId}:tags`, filtered)
    
    // Also remove this tag from all positions
    const positionTags = await kv.get(`user:${userId}:position-tags`) || {}
    for (const positionId in positionTags) {
      positionTags[positionId] = positionTags[positionId].filter((id: string) => id !== tagId)
    }
    await kv.set(`user:${userId}:position-tags`, positionTags)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error deleting tag:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// ============================================================================
// POSITIONS ROUTES - Positions as first-class entities
// ============================================================================

// Get all positions (with pagination and search)
app.get('/make-server-81051942/positions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const page = parseInt(c.req.query('page') || '1')
    const pageSize = parseInt(c.req.query('pageSize') || '50')
    const search = c.req.query('search') || ''
    
    const positions = await kv.get(`user:${userId}:positions`) || []
    
    // Filter by search (ticker or remarks)
    let filteredPositions = positions
    if (search) {
      const searchLower = search.toLowerCase()
      filteredPositions = positions.filter((p: any) => {
        return p.ticker?.toLowerCase().includes(searchLower) ||
               p.remarks?.toLowerCase().includes(searchLower)
      })
    }
    
    // Sort by createdAt descending (newest first)
    const sortedPositions = [...filteredPositions].sort((a: any, b: any) => {
      const aTime = new Date(a.createdAt || a.entryDate).getTime()
      const bTime = new Date(b.createdAt || b.entryDate).getTime()
      return bTime - aTime
    })
    
    const totalItems = sortedPositions.length
    const totalPages = Math.ceil(totalItems / pageSize)
    const startIndex = (page - 1) * pageSize
    const endIndex = startIndex + pageSize
    const paginatedPositions = sortedPositions.slice(startIndex, endIndex)
    
    return c.json({
      data: paginatedPositions,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages
      }
    })
  } catch (error) {
    console.log('Error fetching positions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Create a new position
app.post('/make-server-81051942/positions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const positionData = await c.req.json()
    const positions = await kv.get(`user:${userId}:positions`) || []
    
    const newPosition = {
      id: crypto.randomUUID(),
      ticker: positionData.ticker,
      assetType: positionData.assetType,
      exchange: positionData.exchange || '',
      entryDate: positionData.entryDate,
      exitDate: positionData.exitDate || null,
      initialStopLoss: positionData.initialStopLoss || null,
      currentStopLoss: positionData.currentStopLoss || null,
      tags: positionData.tags || [],
      remarks: positionData.remarks || '',
      createdAt: new Date().toISOString()
    }
    
    positions.push(newPosition)
    await kv.set(`user:${userId}:positions`, positions)
    
    return c.json(newPosition)
  } catch (error) {
    console.log('Error creating position:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update a position
app.put('/make-server-81051942/positions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const positionId = c.req.param('id')
    const updateData = await c.req.json()
    const positions = await kv.get(`user:${userId}:positions`) || []
    
    const index = positions.findIndex((p: any) => p.id === positionId)
    if (index === -1) {
      return c.json({ error: 'Position not found' }, 404)
    }
    
    positions[index] = {
      ...positions[index],
      ...updateData,
      id: positionId // Ensure ID doesn't change
    }
    
    await kv.set(`user:${userId}:positions`, positions)
    
    return c.json(positions[index])
  } catch (error) {
    console.log('Error updating position:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete a position (use ID instead of ticker)
app.delete('/make-server-81051942/positions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const positionId = c.req.param('id')
    
    // Get the position to find its ticker
    const positions = await kv.get(`user:${userId}:positions`) || []
    const position = positions.find((p: any) => p.id === positionId)
    
    if (!position) {
      return c.json({ error: 'Position not found' }, 404)
    }
    
    // Delete the position from the positions array
    const filteredPositions = positions.filter((p: any) => p.id !== positionId)
    await kv.set(`user:${userId}:positions`, filteredPositions)
    
    // Delete all transactions for this ticker
    const transactions = await kv.get(`user:${userId}:transactions`) || []
    const filteredTransactions = transactions.filter((t: any) => t.ticker !== position.ticker)
    await kv.set(`user:${userId}:transactions`, filteredTransactions)
    
    return c.json({ success: true, message: 'Position and all associated transactions deleted' })
  } catch (error) {
    console.log('Error deleting position:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Get position tags
app.get('/make-server-81051942/position-tags', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const positionTags = await kv.get(`user:${userId}:position-tags`) || {}
    return c.json(positionTags)
  } catch (error) {
    console.log('Error fetching position tags:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update position tags
app.put('/make-server-81051942/position-tags/:ticker', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const ticker = c.req.param('ticker')
    const { tagIds } = await c.req.json()
    const positionTags = await kv.get(`user:${userId}:position-tags`) || {}
    
    positionTags[ticker] = tagIds
    await kv.set(`user:${userId}:position-tags`, positionTags)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error updating position tags:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Get position metadata (initial stop loss, etc.)
app.get('/make-server-81051942/positions-metadata', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const metadata = await kv.get(`user:${userId}:positions-metadata`) || {}
    return c.json(metadata)
  } catch (error) {
    console.log('Error fetching positions metadata:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update position metadata
app.put('/make-server-81051942/positions-metadata/:ticker', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const ticker = c.req.param('ticker')
    const data = await c.req.json()
    const metadata = await kv.get(`user:${userId}:positions-metadata`) || {}
    
    metadata[ticker] = { ...metadata[ticker], ...data }
    await kv.set(`user:${userId}:positions-metadata`, metadata)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error updating position metadata:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// NOTE: Position delete endpoint has been moved above with the new positions routes (using ID instead of ticker)

// Market data routes
// Get all cashflows
app.get('/make-server-81051942/cashflows', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const page = parseInt(c.req.query('page') || '1')
    const pageSize = parseInt(c.req.query('pageSize') || '50')
    
    const allCashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    // Sort by date descending (newest first)
    const sortedCashflows = [...allCashflows].sort((a: any, b: any) => 
      new Date(b.date).getTime() - new Date(a.date).getTime()
    )
    
    const totalItems = sortedCashflows.length
    const totalPages = Math.ceil(totalItems / pageSize)
    const startIndex = (page - 1) * pageSize
    const endIndex = startIndex + pageSize
    const paginatedCashflows = sortedCashflows.slice(startIndex, endIndex)
    
    return c.json({
      data: paginatedCashflows,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages
      }
    })
  } catch (error) {
    console.log('Error fetching cashflows:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Add cashflow
app.post('/make-server-81051942/cashflows', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const cashflow = await c.req.json()
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    const newCashflow = {
      ...cashflow,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString()
    }
    
    cashflows.push(newCashflow)
    await kv.set(`user:${userId}:cashflows`, cashflows)
    
    return c.json(newCashflow)
  } catch (error) {
    console.log('Error adding cashflow:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update cashflow
app.put('/make-server-81051942/cashflows/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const cashflowId = c.req.param('id')
    const updatedData = await c.req.json()
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    const index = cashflows.findIndex((cf: any) => cf.id === cashflowId)
    if (index === -1) {
      return c.json({ error: 'Cashflow not found' }, 404)
    }
    
    cashflows[index] = { ...cashflows[index], ...updatedData }
    await kv.set(`user:${userId}:cashflows`, cashflows)
    
    return c.json(cashflows[index])
  } catch (error) {
    console.log('Error updating cashflow:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete cashflow
app.delete('/make-server-81051942/cashflows/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const cashflowId = c.req.param('id')
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    const filtered = cashflows.filter((cf: any) => cf.id !== cashflowId)
    await kv.set(`user:${userId}:cashflows`, filtered)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error deleting cashflow:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Helper function to generate cashflows from recurring cashflow
function generateCashflowsFromRecurring(recurring: any, generateUntilDate: Date) {
  const cashflows = []
  let currentDate = new Date(recurring.startDate)
  const endDate = recurring.endType === 'ON_DATE' ? new Date(recurring.endDate) : generateUntilDate
  let count = 0
  const maxCount = recurring.endType === 'AFTER_COUNT' ? recurring.endCount : 9999
  
  // Start from last generated date if exists
  if (recurring.lastGeneratedDate) {
    currentDate = new Date(recurring.lastGeneratedDate)
    // Add one period to start from next occurrence
    switch (recurring.frequency) {
      case 'DAILY':
        currentDate.setDate(currentDate.getDate() + recurring.interval)
        break
      case 'WEEKLY':
        currentDate.setDate(currentDate.getDate() + (7 * recurring.interval))
        break
      case 'MONTHLY':
        currentDate.setMonth(currentDate.getMonth() + recurring.interval)
        break
      case 'YEARLY':
        currentDate.setFullYear(currentDate.getFullYear() + recurring.interval)
        break
    }
  }
  
  while (currentDate <= endDate && count < maxCount && currentDate <= generateUntilDate) {
    cashflows.push({
      id: crypto.randomUUID(),
      type: recurring.type,
      date: currentDate.toISOString(),
      currency: recurring.currency,
      amount: recurring.amount,
      remarks: recurring.remarks,
      tags: recurring.tags || [],
      recurringCashflowId: recurring.id,
      createdAt: new Date().toISOString()
    })
    
    count++
    
    // Move to next period
    switch (recurring.frequency) {
      case 'DAILY':
        currentDate.setDate(currentDate.getDate() + recurring.interval)
        break
      case 'WEEKLY':
        currentDate.setDate(currentDate.getDate() + (7 * recurring.interval))
        break
      case 'MONTHLY':
        currentDate.setMonth(currentDate.getMonth() + recurring.interval)
        break
      case 'YEARLY':
        currentDate.setFullYear(currentDate.getFullYear() + recurring.interval)
        break
    }
  }
  
  return cashflows
}

// Get all recurring cashflows
app.get('/make-server-81051942/recurring-cashflows', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringCashflows = await kv.get(`user:${userId}:recurring-cashflows`) || []
    return c.json(recurringCashflows)
  } catch (error) {
    console.log('Error fetching recurring cashflows:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Add recurring cashflow and generate instances
app.post('/make-server-81051942/recurring-cashflows', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringData = await c.req.json()
    const recurringCashflows = await kv.get(`user:${userId}:recurring-cashflows`) || []
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    const newRecurring = {
      ...recurringData,
      id: crypto.randomUUID(),
      isActive: true,
      createdAt: new Date().toISOString()
    }
    
    recurringCashflows.push(newRecurring)
    await kv.set(`user:${userId}:recurring-cashflows`, recurringCashflows)
    
    // Generate cashflows up to 12 months in the future
    const generateUntil = new Date()
    generateUntil.setMonth(generateUntil.getMonth() + 12)
    const newCashflows = generateCashflowsFromRecurring(newRecurring, generateUntil)
    
    cashflows.push(...newCashflows)
    await kv.set(`user:${userId}:cashflows`, cashflows)
    
    // Update lastGeneratedDate
    if (newCashflows.length > 0) {
      newRecurring.lastGeneratedDate = newCashflows[newCashflows.length - 1].date
      await kv.set(`user:${userId}:recurring-cashflows`, recurringCashflows)
    }
    
    return c.json({ recurring: newRecurring, generatedCount: newCashflows.length })
  } catch (error) {
    console.log('Error adding recurring cashflow:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update recurring cashflow
app.put('/make-server-81051942/recurring-cashflows/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringId = c.req.param('id')
    const updatedData = await c.req.json()
    const recurringCashflows = await kv.get(`user:${userId}:recurring-cashflows`) || []
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    const index = recurringCashflows.findIndex((rc: any) => rc.id === recurringId)
    if (index === -1) {
      return c.json({ error: 'Recurring cashflow not found' }, 404)
    }
    
    // Update the recurring cashflow
    recurringCashflows[index] = { ...recurringCashflows[index], ...updatedData }
    await kv.set(`user:${userId}:recurring-cashflows`, recurringCashflows)
    
    // Delete future generated cashflows (keep past ones)
    const now = new Date()
    const filteredCashflows = cashflows.filter((cf: any) => 
      cf.recurringCashflowId !== recurringId || new Date(cf.date) < now
    )
    
    // Regenerate future cashflows with new settings
    const generateUntil = new Date()
    generateUntil.setMonth(generateUntil.getMonth() + 12)
    const newCashflows = generateCashflowsFromRecurring(recurringCashflows[index], generateUntil)
    
    filteredCashflows.push(...newCashflows)
    await kv.set(`user:${userId}:cashflows`, filteredCashflows)
    
    // Update lastGeneratedDate
    if (newCashflows.length > 0) {
      recurringCashflows[index].lastGeneratedDate = newCashflows[newCashflows.length - 1].date
      await kv.set(`user:${userId}:recurring-cashflows`, recurringCashflows)
    }
    
    return c.json({ recurring: recurringCashflows[index], regeneratedCount: newCashflows.length })
  } catch (error) {
    console.log('Error updating recurring cashflow:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete recurring cashflow and its future generated cashflows
app.delete('/make-server-81051942/recurring-cashflows/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringId = c.req.param('id')
    const recurringCashflows = await kv.get(`user:${userId}:recurring-cashflows`) || []
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    // Remove recurring cashflow
    const filteredRecurring = recurringCashflows.filter((rc: any) => rc.id !== recurringId)
    await kv.set(`user:${userId}:recurring-cashflows`, filteredRecurring)
    
    // Remove future generated cashflows (keep past ones)
    const now = new Date()
    const filteredCashflows = cashflows.filter((cf: any) => 
      cf.recurringCashflowId !== recurringId || new Date(cf.date) < now
    )
    await kv.set(`user:${userId}:cashflows`, filteredCashflows)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error deleting recurring cashflow:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Regenerate cashflows from recurring patterns (can be called periodically)
app.post('/make-server-81051942/recurring-cashflows/regenerate', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringCashflows = await kv.get(`user:${userId}:recurring-cashflows`) || []
    const cashflows = await kv.get(`user:${userId}:cashflows`) || []
    
    const generateUntil = new Date()
    generateUntil.setMonth(generateUntil.getMonth() + 12)
    
    let totalGenerated = 0
    
    for (const recurring of recurringCashflows) {
      if (!recurring.isActive) continue
      
      const newCashflows = generateCashflowsFromRecurring(recurring, generateUntil)
      cashflows.push(...newCashflows)
      totalGenerated += newCashflows.length
      
      // Update lastGeneratedDate
      if (newCashflows.length > 0) {
        recurring.lastGeneratedDate = newCashflows[newCashflows.length - 1].date
      }
    }
    
    await kv.set(`user:${userId}:cashflows`, cashflows)
    await kv.set(`user:${userId}:recurring-cashflows`, recurringCashflows)
    
    return c.json({ success: true, generatedCount: totalGenerated })
  } catch (error) {
    console.log('Error regenerating cashflows:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// === FX Conversion Routes ===

// Get all FX conversions
app.get('/make-server-81051942/fx-conversions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const page = parseInt(c.req.query('page') || '1')
    const pageSize = parseInt(c.req.query('pageSize') || '50')
    
    const allFXConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    // Sort by date descending (newest first)
    const sortedFXConversions = [...allFXConversions].sort((a: any, b: any) => 
      new Date(b.date).getTime() - new Date(a.date).getTime()
    )
    
    const totalItems = sortedFXConversions.length
    const totalPages = Math.ceil(totalItems / pageSize)
    const startIndex = (page - 1) * pageSize
    const endIndex = startIndex + pageSize
    const paginatedFXConversions = sortedFXConversions.slice(startIndex, endIndex)
    
    return c.json({
      data: paginatedFXConversions,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages
      }
    })
  } catch (error) {
    console.log('Error fetching FX conversions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Add FX conversion
app.post('/make-server-81051942/fx-conversions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const fxConversion = await c.req.json()
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    const newFXConversion = {
      ...fxConversion,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString()
    }
    
    fxConversions.push(newFXConversion)
    await kv.set(`user:${userId}:fx-conversions`, fxConversions)
    
    return c.json(newFXConversion)
  } catch (error) {
    console.log('Error adding FX conversion:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update FX conversion
app.put('/make-server-81051942/fx-conversions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const fxConversionId = c.req.param('id')
    const updatedData = await c.req.json()
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    const index = fxConversions.findIndex((fx: any) => fx.id === fxConversionId)
    if (index === -1) {
      return c.json({ error: 'FX conversion not found' }, 404)
    }
    
    fxConversions[index] = { ...fxConversions[index], ...updatedData }
    await kv.set(`user:${userId}:fx-conversions`, fxConversions)
    
    return c.json(fxConversions[index])
  } catch (error) {
    console.log('Error updating FX conversion:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete FX conversion
app.delete('/make-server-81051942/fx-conversions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const fxConversionId = c.req.param('id')
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    const filtered = fxConversions.filter((fx: any) => fx.id !== fxConversionId)
    await kv.set(`user:${userId}:fx-conversions`, filtered)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error deleting FX conversion:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Helper function to generate FX conversions from recurring FX conversion
function generateFXConversionsFromRecurring(recurring: any, generateUntilDate: Date) {
  const fxConversions = []
  let currentDate = new Date(recurring.startDate)
  const endDate = recurring.endType === 'ON_DATE' ? new Date(recurring.endDate) : generateUntilDate
  let count = 0
  const maxCount = recurring.endType === 'AFTER_COUNT' ? recurring.endCount : 9999
  
  // Start from last generated date if exists
  if (recurring.lastGeneratedDate) {
    currentDate = new Date(recurring.lastGeneratedDate)
    // Add one period to start from next occurrence
    switch (recurring.frequency) {
      case 'DAILY':
        currentDate.setDate(currentDate.getDate() + recurring.interval)
        break
      case 'WEEKLY':
        currentDate.setDate(currentDate.getDate() + (7 * recurring.interval))
        break
      case 'MONTHLY':
        currentDate.setMonth(currentDate.getMonth() + recurring.interval)
        break
      case 'YEARLY':
        currentDate.setFullYear(currentDate.getFullYear() + recurring.interval)
        break
    }
  }
  
  while (currentDate <= endDate && count < maxCount && currentDate <= generateUntilDate) {
    fxConversions.push({
      id: crypto.randomUUID(),
      date: currentDate.toISOString(),
      fromCurrency: recurring.fromCurrency,
      fromAmount: recurring.fromAmount,
      toCurrency: recurring.toCurrency,
      toAmount: recurring.toAmount,
      transactionCostCurrency: recurring.transactionCostCurrency,
      transactionCost: recurring.transactionCost,
      remarks: recurring.remarks,
      tags: recurring.tags || [],
      recurringFXConversionId: recurring.id,
      createdAt: new Date().toISOString()
    })
    
    count++
    
    // Move to next period
    switch (recurring.frequency) {
      case 'DAILY':
        currentDate.setDate(currentDate.getDate() + recurring.interval)
        break
      case 'WEEKLY':
        currentDate.setDate(currentDate.getDate() + (7 * recurring.interval))
        break
      case 'MONTHLY':
        currentDate.setMonth(currentDate.getMonth() + recurring.interval)
        break
      case 'YEARLY':
        currentDate.setFullYear(currentDate.getFullYear() + recurring.interval)
        break
    }
  }
  
  return fxConversions
}

// Get all recurring FX conversions
app.get('/make-server-81051942/recurring-fx-conversions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringFXConversions = await kv.get(`user:${userId}:recurring-fx-conversions`) || []
    return c.json(recurringFXConversions)
  } catch (error) {
    console.log('Error fetching recurring FX conversions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Add recurring FX conversion and generate instances
app.post('/make-server-81051942/recurring-fx-conversions', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringData = await c.req.json()
    const recurringFXConversions = await kv.get(`user:${userId}:recurring-fx-conversions`) || []
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    const newRecurring = {
      ...recurringData,
      id: crypto.randomUUID(),
      isActive: true,
      createdAt: new Date().toISOString()
    }
    
    recurringFXConversions.push(newRecurring)
    await kv.set(`user:${userId}:recurring-fx-conversions`, recurringFXConversions)
    
    // Generate FX conversions up to 12 months in the future
    const generateUntil = new Date()
    generateUntil.setMonth(generateUntil.getMonth() + 12)
    const newFXConversions = generateFXConversionsFromRecurring(newRecurring, generateUntil)
    
    fxConversions.push(...newFXConversions)
    await kv.set(`user:${userId}:fx-conversions`, fxConversions)
    
    // Update lastGeneratedDate
    if (newFXConversions.length > 0) {
      newRecurring.lastGeneratedDate = newFXConversions[newFXConversions.length - 1].date
      await kv.set(`user:${userId}:recurring-fx-conversions`, recurringFXConversions)
    }
    
    return c.json({ recurring: newRecurring, generatedCount: newFXConversions.length })
  } catch (error) {
    console.log('Error adding recurring FX conversion:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Update recurring FX conversion
app.put('/make-server-81051942/recurring-fx-conversions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringId = c.req.param('id')
    const updatedData = await c.req.json()
    const recurringFXConversions = await kv.get(`user:${userId}:recurring-fx-conversions`) || []
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    const index = recurringFXConversions.findIndex((rc: any) => rc.id === recurringId)
    if (index === -1) {
      return c.json({ error: 'Recurring FX conversion not found' }, 404)
    }
    
    // Update the recurring FX conversion
    recurringFXConversions[index] = { ...recurringFXConversions[index], ...updatedData }
    await kv.set(`user:${userId}:recurring-fx-conversions`, recurringFXConversions)
    
    // Delete future generated FX conversions (keep past ones)
    const now = new Date()
    const filteredFXConversions = fxConversions.filter((fx: any) => 
      fx.recurringFXConversionId !== recurringId || new Date(fx.date) < now
    )
    
    // Regenerate future FX conversions with new settings
    const generateUntil = new Date()
    generateUntil.setMonth(generateUntil.getMonth() + 12)
    const newFXConversions = generateFXConversionsFromRecurring(recurringFXConversions[index], generateUntil)
    
    filteredFXConversions.push(...newFXConversions)
    await kv.set(`user:${userId}:fx-conversions`, filteredFXConversions)
    
    // Update lastGeneratedDate
    if (newFXConversions.length > 0) {
      recurringFXConversions[index].lastGeneratedDate = newFXConversions[newFXConversions.length - 1].date
      await kv.set(`user:${userId}:recurring-fx-conversions`, recurringFXConversions)
    }
    
    return c.json({ recurring: recurringFXConversions[index], regeneratedCount: newFXConversions.length })
  } catch (error) {
    console.log('Error updating recurring FX conversion:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Delete recurring FX conversion and its future generated FX conversions
app.delete('/make-server-81051942/recurring-fx-conversions/:id', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringId = c.req.param('id')
    const recurringFXConversions = await kv.get(`user:${userId}:recurring-fx-conversions`) || []
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    // Remove recurring FX conversion
    const filteredRecurring = recurringFXConversions.filter((rc: any) => rc.id !== recurringId)
    await kv.set(`user:${userId}:recurring-fx-conversions`, filteredRecurring)
    
    // Remove future generated FX conversions (keep past ones)
    const now = new Date()
    const filteredFXConversions = fxConversions.filter((fx: any) => 
      fx.recurringFXConversionId !== recurringId || new Date(fx.date) < now
    )
    await kv.set(`user:${userId}:fx-conversions`, filteredFXConversions)
    
    return c.json({ success: true })
  } catch (error) {
    console.log('Error deleting recurring FX conversion:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Regenerate FX conversions from recurring patterns
app.post('/make-server-81051942/recurring-fx-conversions/regenerate', async (c) => {
  try {
    const userId = await verifyAuth(c.req.raw)
    if (!userId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    
    const recurringFXConversions = await kv.get(`user:${userId}:recurring-fx-conversions`) || []
    const fxConversions = await kv.get(`user:${userId}:fx-conversions`) || []
    
    const generateUntil = new Date()
    generateUntil.setMonth(generateUntil.getMonth() + 12)
    
    let totalGenerated = 0
    
    for (const recurring of recurringFXConversions) {
      if (!recurring.isActive) continue
      
      const newFXConversions = generateFXConversionsFromRecurring(recurring, generateUntil)
      fxConversions.push(...newFXConversions)
      totalGenerated += newFXConversions.length
      
      // Update lastGeneratedDate
      if (newFXConversions.length > 0) {
        recurring.lastGeneratedDate = newFXConversions[newFXConversions.length - 1].date
      }
    }
    
    await kv.set(`user:${userId}:fx-conversions`, fxConversions)
    await kv.set(`user:${userId}:recurring-fx-conversions`, recurringFXConversions)
    
    return c.json({ success: true, generatedCount: totalGenerated })
  } catch (error) {
    console.log('Error regenerating FX conversions:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

app.get('/make-server-81051942/market/price/:ticker/:assetType', async (c) => {
  try {
    const ticker = c.req.param('ticker')
    const assetType = c.req.param('assetType') as 'STOCK' | 'CRYPTO'
    
    const price = await marketData.getCurrentPrice(ticker, assetType)
    return c.json({ ticker, price })
  } catch (error) {
    console.log(`Error fetching price for ${c.req.param('ticker')}:`, error)
    return c.json({ error: 'Failed to fetch price' }, 500)
  }
})

app.post('/make-server-81051942/market/batch', async (c) => {
  try {
    const { tickers } = await c.req.json()
    const prices = await marketData.getBatchPrices(tickers)
    return c.json(prices)
  } catch (error) {
    console.log('Error fetching batch prices:', error)
    return c.json({ error: 'Failed to fetch prices' }, 500)
  }
})

app.get('/make-server-81051942/market/benchmark/:symbol', async (c) => {
  try {
    const symbol = c.req.param('symbol')
    const startDate = new Date(c.req.query('startDate') || '')
    const endDate = new Date(c.req.query('endDate') || '')
    
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      return c.json({ error: 'Invalid date parameters' }, 400)
    }
    
    const data = await marketData.getBenchmarkData(symbol, startDate, endDate)
    return c.json(data)
  } catch (error) {
    console.log('Error fetching benchmark data:', error)
    return c.json({ error: 'Failed to fetch benchmark data' }, 500)
  }
})

Deno.serve(app.fetch)