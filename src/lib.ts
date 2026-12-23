import { createClient } from '@supabase/supabase-js'

export const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
export const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const configured = Boolean(url && key && !url.includes('YOUR_PROJECT') && !key.includes('YOUR_KEY'))
export const db = configured ? createClient(url!, key!) : null

export type Role = 'admin' | 'editor' | 'viewer'
export type PlanningState = 'planning' | 'planned'
export type TripStatus = PlanningState | 'in_progress' | 'complete'
export type Family = { id: string; name: string; created_at: string }
export type Member = { family_id: string; user_id: string; role: Role; display_name: string | null; email: string | null }
export type Trip = { id: string; family_id: string; title: string; destination: string; start_date: string | null; end_date: string | null; time_zone: string; planning_state: PlanningState; created_at: string }
export type Kind = 'flight' | 'train' | 'transport' | 'lodging' | 'activity' | 'food' | 'note'
export type Item = {
  id: string; trip_id: string; kind: Kind; title: string; start_at: string | null; end_at: string | null;
  start_time_zone: string | null; end_time_zone: string | null; location: string | null;
  end_location: string | null; confirmation: string | null; link: string | null; notes: string | null;
  day_date: string | null; details: Record<string, string | number | null>; created_at: string
}

export function dateInZone(iso: string, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso))
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}
export function tripStatus(trip: Trip, now = new Date().toISOString()): TripStatus {
  const day = dateInZone(now, trip.time_zone)
  if (trip.end_date && day > trip.end_date) return 'complete'
  if (trip.start_date && trip.end_date && day >= trip.start_date && day <= trip.end_date) return 'in_progress'
  return trip.planning_state
}
export function timeInZone(iso: string, zone: string) {
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso))
}
export function addDays(day: string, count: number) {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + count); return d.toISOString().slice(0, 10)
}
export function daysBetween(start: string, end: string) {
  const days: string[] = []
  for (let d = start; d <= end && days.length < 370; d = addDays(d, 1)) days.push(d)
  return days
}
export function dayLabel(day: string, options: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
}
export function itemDays(item: Item, trip: Trip): string[] {
  const start = item.start_at ? dateInZone(item.start_at, item.start_time_zone || trip.time_zone) : item.day_date
  if (!start) return []
  const endDate = item.details?.end_date
  const end = item.end_at ? dateInZone(item.end_at, item.end_time_zone || item.start_time_zone || trip.time_zone) : typeof endDate === 'string' ? endDate : start
  // Checkout day is excluded from the lodging banner, but the booking remains accessible in trip details.
  const last = item.kind === 'lodging' && end > start ? addDays(end, -1) : end
  return daysBetween(start, last < start ? start : last)
}
export function safeLink(value: string | null) {
  if (!value) return null
  try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) ? u.href : null } catch { return null }
}
export function exportTrip(trip: Trip, items: Item[]) {
  const data = JSON.stringify({ format: 'gather-and-go-trip', version: 1, exported_at: new Date().toISOString(), trip, items }, null, 2)
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  a.download = `${trip.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'trip'}.json`; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
