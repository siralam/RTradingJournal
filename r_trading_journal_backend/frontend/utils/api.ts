import { projectId, publicAnonKey } from './supabase/info'
import { Transaction, Tag, UserSettings, Cashflow, FXConversion, RecurringFXConversion } from '../types'

// NestJS Backend API (migrated endpoints)
const NESTJS_API_BASE = 'http://localhost:3001'

// Supabase API (legacy endpoints - to be migrated)
const SUPABASE_API_BASE = `https://${projectId}.supabase.co/functions/v1/make-server-81051942`

let accessToken: string | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
}

export function getAccessToken() {
  return accessToken
}

function getHeaders() {
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${accessToken || publicAnonKey}`
  }
}

function getNestJSHeaders() {
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${accessToken}`
  }
}

// ============================================================================
// AUTHENTICATION API - Migrated to NestJS
// ============================================================================

export async function signup(email: string, password: string, name: string) {
  try {
    const response = await fetch(`${NESTJS_API_BASE}/users/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name })
    })
    
    const data = await response.json()
    
    if (!response.ok) {
      console.error('Signup API error:', data)
      throw new Error(data.message || data.error || 'Signup failed')
    }
    
    return data
  } catch (error) {
    console.error('Signup request error:', error)
    throw error
  }
}

export async function login(email: string, password: string) {
  try {
    const response = await fetch(`${NESTJS_API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    })
    
    const data = await response.json()
    
    if (!response.ok) {
      console.error('Login API error:', data)
      throw new Error(data.message || data.error || 'Login failed')
    }
    
    return data
  } catch (error) {
    console.error('Login request error:', error)
    throw error
  }
}

// ============================================================================
// USER SETTINGS API - Migrated to NestJS
// ============================================================================

export async function getUserSettings(): Promise<UserSettings> {
  const response = await fetch(`${NESTJS_API_BASE}/user/settings`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch user settings')
  }
  
  return response.json()
}

export async function updateUserSettings(settings: UserSettings) {
  const response = await fetch(`${NESTJS_API_BASE}/user/settings`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(settings)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update user settings')
  }
  
  return response.json()
}

// ============================================================================
// TRANSACTIONS API - Migrated to NestJS (GET/POST only, PUT/DELETE still on Supabase)
// ============================================================================

export async function getTransactions() {
  const response = await fetch(`${NESTJS_API_BASE}/transactions?page=1&pageSize=10000`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch transactions')
  }
  
  const result = await response.json()
  // Handle paginated response format
  return result.data || result
}

export async function getTransactionsPaginated(page: number = 1, pageSize: number = 50, search?: string) {
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : ''
  const response = await fetch(`${NESTJS_API_BASE}/transactions?page=${page}&pageSize=${pageSize}${searchParam}`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch transactions')
  }
  
  return response.json()
}

export async function addTransaction(transaction: Omit<Transaction, 'id' | 'createdAt'>): Promise<Transaction> {
  const response = await fetch(`${NESTJS_API_BASE}/transactions`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(transaction)
  })
  
  if (!response.ok) {
    throw new Error('Failed to add transaction')
  }
  
  return response.json()
}

// Still on Supabase (to be migrated)
export async function updateTransaction(id: string, transaction: Partial<Transaction>): Promise<Transaction> {
  const response = await fetch(`${SUPABASE_API_BASE}/transactions/${id}`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify(transaction)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update transaction')
  }
  
  return response.json()
}

// Still on Supabase (to be migrated)
export async function deleteTransaction(id: string) {
  const response = await fetch(`${SUPABASE_API_BASE}/transactions/${id}`, {
    method: 'DELETE',
    headers: getHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete transaction')
  }
  
  return response.json()
}

// Still on Supabase (to be migrated)
export async function bulkDeleteTransactions(ids: string[]) {
  const response = await fetch(`${SUPABASE_API_BASE}/transactions/bulk-delete`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({ ids })
  })
  
  if (!response.ok) {
    throw new Error('Failed to bulk delete transactions')
  }
  
  return response.json()
}

// ============================================================================
// TAGS API - Migrated to NestJS
// ============================================================================

export async function getTags(): Promise<Tag[]> {
  const response = await fetch(`${NESTJS_API_BASE}/tags`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch tags')
  }
  
  return response.json()
}

export async function createTag(name: string, color?: string): Promise<Tag> {
  const response = await fetch(`${NESTJS_API_BASE}/tags`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify({ name, color })
  })
  
  if (!response.ok) {
    throw new Error('Failed to create tag')
  }
  
  return response.json()
}

export async function updateTag(id: string, data: Partial<Tag>): Promise<Tag> {
  const response = await fetch(`${NESTJS_API_BASE}/tags/${id}`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(data)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update tag')
  }
  
  return response.json()
}

export async function deleteTag(id: string) {
  const response = await fetch(`${NESTJS_API_BASE}/tags/${id}`, {
    method: 'DELETE',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete tag')
  }
}

// ============================================================================
// POSITION TAGS & METADATA (Legacy) - Still on Supabase (to be migrated)
// ============================================================================

export async function getPositionTags(): Promise<Record<string, string[]>> {
  const response = await fetch(`${SUPABASE_API_BASE}/position-tags`, {
    headers: getHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch position tags')
  }
  
  return response.json()
}

export async function updatePositionTags(ticker: string, tagIds: string[]) {
  const response = await fetch(`${SUPABASE_API_BASE}/position-tags/${ticker}`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify({ tagIds })
  })
  
  if (!response.ok) {
    throw new Error('Failed to update position tags')
  }
  
  return response.json()
}

export async function getPositionsMetadata(): Promise<Record<string, any>> {
  const response = await fetch(`${SUPABASE_API_BASE}/positions-metadata`, {
    headers: getHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch positions metadata')
  }
  
  return response.json()
}

export async function updatePositionMetadata(ticker: string, data: any) {
  const response = await fetch(`${SUPABASE_API_BASE}/positions-metadata/${ticker}`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify(data)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update position metadata')
  }
  
  return response.json()
}

// ============================================================================
// POSITIONS API - Migrated to NestJS (GET/POST only, PUT/DELETE still on Supabase)
// ============================================================================

export async function getPositions() {
  const response = await fetch(`${NESTJS_API_BASE}/positions?page=1&pageSize=10000`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch positions')
  }
  
  const result = await response.json()
  // Handle paginated response format
  return result.data || result
}

export async function getPositionsPaginated(page: number = 1, pageSize: number = 50, search?: string) {
  const searchParam = search ? `&search=${encodeURIComponent(search)}` : ''
  const response = await fetch(`${NESTJS_API_BASE}/positions?page=${page}&pageSize=${pageSize}${searchParam}`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch positions')
  }
  
  return response.json()
}

export async function createPosition(position: any) {
  const response = await fetch(`${NESTJS_API_BASE}/positions`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(position)
  })
  
  if (!response.ok) {
    throw new Error('Failed to create position')
  }
  
  return response.json()
}

// Still on Supabase (to be migrated)
export async function updatePosition(id: string, data: any) {
  const response = await fetch(`${SUPABASE_API_BASE}/positions/${id}`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify(data)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update position')
  }
  
  return response.json()
}

// Still on Supabase (to be migrated)
export async function deletePosition(id: string) {
  const response = await fetch(`${SUPABASE_API_BASE}/positions/${id}`, {
    method: 'DELETE',
    headers: getHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete position')
  }
  
  return response.json()
}

// Still on Supabase (to be migrated)
export async function bulkDeletePositions(ids: string[]) {
  const response = await fetch(`${SUPABASE_API_BASE}/positions/bulk-delete`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({ ids })
  })
  
  if (!response.ok) {
    throw new Error('Failed to bulk delete positions')
  }
  
  return response.json()
}

// ============================================================================
// CASHFLOWS API - Still on Supabase (to be migrated)
// ============================================================================

export async function getCashflows(): Promise<Cashflow[]> {
  const response = await fetch(`${SUPABASE_API_BASE}/cashflows?page=1&pageSize=10000`, {
    headers: getHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch cashflows')
  }
  
  const result = await response.json()
  // Handle paginated response format
  return result.data || result
}

// ============================================================================
// CASHFLOWS API - Migrated to NestJS
// ============================================================================

export async function getCashflowsPaginated(page: number = 1, pageSize: number = 50) {
  const response = await fetch(`${NESTJS_API_BASE}/cashflows?page=${page}&pageSize=${pageSize}`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch cashflows')
  }
  
  return response.json()
}

export async function addCashflow(cashflow: Omit<Cashflow, 'id' | 'createdAt'>): Promise<Cashflow> {
  const response = await fetch(`${NESTJS_API_BASE}/cashflows`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(cashflow)
  })
  
  if (!response.ok) {
    throw new Error('Failed to add cashflow')
  }
  
  return response.json()
}

export async function updateCashflow(id: string, cashflow: Partial<Cashflow>): Promise<Cashflow> {
  const response = await fetch(`${NESTJS_API_BASE}/cashflows/${id}`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(cashflow)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update cashflow')
  }
  
  return response.json()
}

export async function deleteCashflow(id: string) {
  const response = await fetch(`${NESTJS_API_BASE}/cashflows/${id}`, {
    method: 'DELETE',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete cashflow')
  }
  
  return response.json()
}

export async function bulkDeleteCashflows(ids: string[]) {
  const response = await fetch(`${NESTJS_API_BASE}/cashflows/bulk-delete`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify({ ids })
  })
  
  if (!response.ok) {
    throw new Error('Failed to bulk delete cashflows')
  }
  
  return response.json()
}

// ============================================================================
// RECURRING CASHFLOWS API - Migrated to NestJS
// ============================================================================

export async function getRecurringCashflows(): Promise<any[]> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-cashflows`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch recurring cashflows')
  }
  
  return response.json()
}

export async function addRecurringCashflow(recurring: any): Promise<any> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-cashflows`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(recurring)
  })
  
  if (!response.ok) {
    throw new Error('Failed to add recurring cashflow')
  }
  
  return response.json()
}

export async function updateRecurringCashflow(id: string, recurring: any): Promise<any> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-cashflows/${id}`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(recurring)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update recurring cashflow')
  }
  
  return response.json()
}

export async function deleteRecurringCashflow(id: string) {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-cashflows/${id}`, {
    method: 'DELETE',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete recurring cashflow')
  }
  
  return response.json()
}

export async function regenerateRecurringCashflows(): Promise<any> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-cashflows/regenerate`, {
    method: 'POST',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to regenerate recurring cashflows')
  }
  
  return response.json()
}

// ============================================================================
// FX CONVERSIONS API - Migrated to NestJS
// ============================================================================

export async function getFXConversions(): Promise<FXConversion[]> {
  const response = await fetch(`${NESTJS_API_BASE}/fx-conversions?page=1&pageSize=10000`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch FX conversions')
  }
  
  const result = await response.json()
  // Handle paginated response format
  return result.data || result
}

export async function getFXConversionsPaginated(page: number = 1, pageSize: number = 50) {
  const response = await fetch(`${NESTJS_API_BASE}/fx-conversions?page=${page}&pageSize=${pageSize}`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch FX conversions')
  }
  
  return response.json()
}

export async function addFXConversion(fxConversion: Omit<FXConversion, 'id' | 'createdAt'>): Promise<FXConversion> {
  const response = await fetch(`${NESTJS_API_BASE}/fx-conversions`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(fxConversion)
  })
  
  if (!response.ok) {
    throw new Error('Failed to add FX conversion')
  }
  
  return response.json()
}

export async function updateFXConversion(id: string, fxConversion: Partial<FXConversion>): Promise<FXConversion> {
  const response = await fetch(`${NESTJS_API_BASE}/fx-conversions/${id}`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(fxConversion)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update FX conversion')
  }
  
  return response.json()
}

export async function deleteFXConversion(id: string) {
  const response = await fetch(`${NESTJS_API_BASE}/fx-conversions/${id}`, {
    method: 'DELETE',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete FX conversion')
  }
  
  return response.json()
}

export async function bulkDeleteFXConversions(ids: string[]) {
  const response = await fetch(`${NESTJS_API_BASE}/fx-conversions/bulk-delete`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify({ ids })
  })
  
  if (!response.ok) {
    throw new Error('Failed to bulk delete FX conversions')
  }
  
  return response.json()
}

// ============================================================================
// RECURRING FX CONVERSIONS API - Migrated to NestJS
// ============================================================================

export async function getRecurringFXConversions(): Promise<RecurringFXConversion[]> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-fx-conversions`, {
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to fetch recurring FX conversions')
  }
  
  return response.json()
}

export async function addRecurringFXConversion(recurring: any): Promise<any> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-fx-conversions`, {
    method: 'POST',
    headers: getNestJSHeaders(),
    body: JSON.stringify(recurring)
  })
  
  if (!response.ok) {
    throw new Error('Failed to add recurring FX conversion')
  }
  
  return response.json()
}

export async function updateRecurringFXConversion(id: string, recurring: any): Promise<any> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-fx-conversions/${id}`, {
    method: 'PUT',
    headers: getNestJSHeaders(),
    body: JSON.stringify(recurring)
  })
  
  if (!response.ok) {
    throw new Error('Failed to update recurring FX conversion')
  }
  
  return response.json()
}

export async function deleteRecurringFXConversion(id: string) {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-fx-conversions/${id}`, {
    method: 'DELETE',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to delete recurring FX conversion')
  }
  
  return response.json()
}

export async function regenerateRecurringFXConversions(): Promise<any> {
  const response = await fetch(`${NESTJS_API_BASE}/recurring-fx-conversions/regenerate`, {
    method: 'POST',
    headers: getNestJSHeaders()
  })
  
  if (!response.ok) {
    throw new Error('Failed to regenerate recurring FX conversions')
  }
  
  return response.json()
}