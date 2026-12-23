import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, Clock3, Copy, Download, ExternalLink, LogOut, MapPin, Menu, Moon, MoreHorizontal, Plus, Settings2, ShieldCheck, Sun, Trash2, Users, X } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { configured, dateInZone, dayLabel, daysBetween, db, exportTrip, itemDays, safeLink, timeInZone, type Family, type Item, type Kind, type Member, type Role, type Trip, type PlanningState, type TripStatus, tripStatus } from './lib'
import './style.css'
import './theme.css'
import './delete.css'
import './groups.css'
import './redesign.css'

type View = 'trips' | 'trip' | 'family'
type Form = 'trip' | 'item' | null
const kinds: { value: Kind; label: string; icon: string }[] = [
  { value: 'flight', label: 'Flight', icon: '✈' }, { value: 'train', label: 'Train', icon: '🚆' },
  { value: 'transport', label: 'Other travel', icon: '🚕' }, { value: 'lodging', label: 'Stay', icon: '⌂' },
  { value: 'activity', label: 'Activity', icon: '◉' }, { value: 'food', label: 'Food', icon: '♨' },
  { value: 'note', label: 'Note', icon: '✎' },
]
const kindLabel = (kind: Kind) => kinds.find(k => k.value === kind)?.label || kind
const kindIcon = (kind: Kind) => kinds.find(k => k.value === kind)?.icon || '◉'
const detailLabels: Record<string, string> = { end_date: 'End day', provider: 'Airline or operator', cuisine: 'Cuisine', party_size: 'Party size', room: 'Room or unit', category: 'Category' }
const statusLabel = (status: TripStatus) => status === 'in_progress' ? 'In progress' : status === 'complete' ? 'Complete' : status === 'planned' ? 'Planned' : 'Planning'
const today = () => new Date().toISOString().slice(0, 10)
const readableError = (e: unknown) => e instanceof Error ? e.message : String(e)
function localInput(iso: string | null, zone: string) {
  if (!iso) return ''
  const d = new Date(iso)
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}
function zonedIso(value: string, zone: string) {
  if (!value) return null
  const wanted = new Date(`${value}:00Z`).getTime()
  let guess = wanted
  for (let n = 0; n < 3; n++) {
    const p = localInput(new Date(guess).toISOString(), zone)
    guess += wanted - new Date(`${p}:00Z`).getTime()
  }
  return new Date(guess).toISOString()
}
function App() {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [familiesLoaded, setFamiliesLoaded] = useState(false)
  const [families, setFamilies] = useState<Family[]>([])
  const [groupRoles, setGroupRoles] = useState<Record<string, Role>>({})
  const [familyId, setFamilyId] = useState<string | null>(null)
  const currentGroupId = useRef<string | null>(null)
  currentGroupId.current = familyId
  const [members, setMembers] = useState<Member[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [tripId, setTripId] = useState<string | null>(null)
  const [view, setView] = useState<View>('trips')
  const [day, setDay] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(null)
  const [editTrip, setEditTrip] = useState<Trip | null>(null)
  const [editItem, setEditItem] = useState<Item | null>(null)
  const [detail, setDetail] = useState<Item | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [nowIso, setNowIso] = useState(() => new Date().toISOString())
  const [inviteUrl, setInviteUrl] = useState('')
  const [inviteRole, setInviteRole] = useState<Role>('editor')
  const [invites, setInvites] = useState<{ id: string; role: Role; expires_at: string; used_at: string | null; revoked_at: string | null }[]>([])
  const [pendingInvite, setPendingInvite] = useState(() => {
    const token = new URLSearchParams(location.search).get('invite')
    if (token) { sessionStorage.setItem('family-invite', token); history.replaceState(null, '', location.pathname) }
    return token || sessionStorage.getItem('family-invite')
  })
  const [creatingFamily, setCreatingFamily] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'trip' | 'family'; id: string; name: string } | null>(null)
  const [confirmationText, setConfirmationText] = useState('')
  const family = families.find(f => f.id === familyId)
  const role = members.find(m => m.user_id === user?.id)?.role
  const canEdit = role === 'admin' || role === 'editor'
  const tripFormGroups = families.filter(g => g.id === (editTrip?.family_id || familyId) || ((!editTrip || role === 'admin') && (groupRoles[g.id] === 'admin' || groupRoles[g.id] === 'editor')))
  const trip = trips.find(t => t.id === tripId)
  const nextDeparture = trips.filter(t => t.start_date && t.start_date >= dateInZone(nowIso, t.time_zone)).sort((a, b) => (a.start_date || '').localeCompare(b.start_date || ''))[0]
  const openTripCount = trips.filter(t => tripStatus(t, nowIso) !== 'complete').length
  const currentTripStatus = trip ? tripStatus(trip, nowIso) : null
  const tripToday = trip ? dateInZone(nowIso, trip.time_zone) : today()

  useEffect(() => { const timer = window.setInterval(() => setNowIso(new Date().toISOString()), 60_000); return () => window.clearInterval(timer) }, [])

  useEffect(() => {
    if (!db) { setReady(true); return }
    db.auth.getUser().then(({ data }) => { setUser(data.user); setReady(true) }).catch(e => { setError(readableError(e)); setReady(true) })
    const { data: { subscription } } = db.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null))
    return () => subscription.unsubscribe()
  }, [])
  async function loadFamilies() {
    if (!db || !user) return
    const [groupsResult, rolesResult] = await Promise.all([
      db.from('family_spaces').select('*').order('created_at'),
      db.from('family_members').select('family_id,role').eq('user_id', user.id),
    ])
    if (groupsResult.error) throw groupsResult.error
    if (rolesResult.error) throw rolesResult.error
    const data = groupsResult.data || []
    setFamilies(data)
    setGroupRoles(Object.fromEntries((rolesResult.data || []).map(r => [r.family_id, r.role as Role])))
    setFamilyId(current => {
      const preferred = current || localStorage.getItem('gather-go-group')
      return data.some(f => f.id === preferred) ? preferred : data[0]?.id || null
    })
    setFamiliesLoaded(true)
  }
  useEffect(() => { if (user) loadFamilies().catch(e => { setError(readableError(e)); setFamiliesLoaded(true) }); else { setFamilies([]); setGroupRoles({}); setFamilyId(null); setFamiliesLoaded(false) } }, [user?.id])
  useEffect(() => { if (familyId) localStorage.setItem('gather-go-group', familyId) }, [familyId])
  async function loadFamily() {
    if (!db || !familyId) return
    const requestedGroupId = familyId
    const [m, t] = await Promise.all([db.from('family_members').select('*').eq('family_id', familyId), db.from('trips').select('*').eq('family_id', familyId).order('start_date')])
    if (m.error) throw m.error; if (t.error) throw t.error
    if (currentGroupId.current !== requestedGroupId) return
    setMembers(m.data || []); setTrips(t.data || [])
    if (tripId && !t.data?.some(x => x.id === tripId)) { setTripId(null); setView('trips') }
  }
  useEffect(() => { setTripId(null); setView('trips'); setMembers([]); setTrips([]); setInvites([]); setInviteUrl(''); if (familyId) loadFamily().catch(e => setError(readableError(e))) }, [familyId])
  async function loadItems(id: string) {
    if (!db) return
    const { data, error } = await db.from('itinerary_items').select('*').eq('trip_id', id).order('start_at', { nullsFirst: false })
    if (error) throw error
    setItems(data || [])
  }
  useEffect(() => { if (tripId) loadItems(tripId).catch(e => setError(readableError(e))); else setItems([]) }, [tripId])
  useEffect(() => {
    if (!user || !pendingInvite || !db) return
    setBusy(true)
    db.rpc('redeem_invitation', { p_token: pendingInvite }).then(async ({ data, error }) => {
      if (error) setError(error.message)
      else { sessionStorage.removeItem('family-invite'); setPendingInvite(null); try { await loadFamilies(); setFamilyId(data) } catch (e) { setError(readableError(e)) } }
      setBusy(false)
    })
  }, [user?.id, pendingInvite])
  async function run(work: () => Promise<void>) { setError(''); setBusy(true); try { await work() } catch (e) { setError(readableError(e)) } finally { setBusy(false) } }
  async function createFamily(name: string) {
    await run(async () => { const { data, error } = await db!.rpc('create_family', { p_name: name }); if (error) throw error; await loadFamilies(); setFamilyId(data); setCreatingFamily(false); setView('trips') })
  }
  async function createInvite() {
    if (!familyId) return
    await run(async () => {
      const { data, error } = await db!.rpc('create_invitation', { p_family_id: familyId, p_role: inviteRole })
      if (error) throw error
      const link = new URL(location.href); link.search = ''; link.hash = ''; link.searchParams.set('invite', data)
      setInviteUrl(link.toString()); await loadInvites()
    })
  }
  async function loadInvites() {
    if (!db || !familyId || role !== 'admin') return
    const { data, error } = await db.from('invitations').select('id,role,expires_at,used_at,revoked_at').eq('family_id', familyId).order('created_at', { ascending: false })
    if (error) throw error; setInvites(data || [])
  }
  useEffect(() => { if (view === 'family' && role === 'admin') loadInvites().catch(e => setError(readableError(e))) }, [view, familyId, role])
  const tripDays = useMemo(() => trip?.start_date && trip.end_date ? [...new Set([...daysBetween(trip.start_date, trip.end_date), ...items.flatMap(i => itemDays(i, trip))])].sort() : [], [trip, items])
  const visibleDay = day && tripDays.includes(day) ? day : tripDays.includes(tripToday) ? tripToday : tripDays[0]
  const dayItems = useMemo(() => trip ? items.filter(i => itemDays(i, trip).includes(visibleDay)).sort((a, b) => (a.start_at || '').localeCompare(b.start_at || '')) : [], [items, trip, visibleDay])
  const stays = dayItems.filter(i => i.kind === 'lodging')
  const timed = dayItems.filter(i => i.kind !== 'note' && i.kind !== 'lodging')
  const notes = dayItems.filter(i => i.kind === 'note')
  function openTrip(t: Trip) { setTripId(t.id); setDay(null); setView('trip'); setShowMenu(false) }
  function openForm(type: Form, value?: Trip | Item) { setEditTrip(type === 'trip' ? value as Trip || null : null); setEditItem(type === 'item' ? value as Item || null : null); setForm(type) }
  async function saveTrip(payload: Partial<Trip>, existing: Trip | null) {
    await run(async () => {
      if (existing) {
        const updated = { ...existing, ...payload }
        const { error } = await db!.rpc('update_trip', {
          p_trip_id: existing.id, p_group_id: updated.family_id, p_title: updated.title,
          p_destination: updated.destination, p_start_date: updated.start_date,
          p_end_date: updated.end_date, p_time_zone: updated.time_zone, p_planning_state: updated.planning_state,
        })
        if (error) throw error
        setForm(null)
        if (updated.family_id !== familyId) { setTripId(null); setFamilyId(updated.family_id); setView('trips') }
        else await loadFamily()
      } else {
        const { data, error } = await db!.from('trips').insert(payload).select().single()
        if (error) throw error
        setForm(null)
        if (data.family_id !== familyId) { setFamilyId(data.family_id); setView('trips') }
        else { await loadFamily(); openTrip(data) }
      }
    })
  }
  async function changePlanningState(value: PlanningState) {
    if (trip) await saveTrip({ planning_state: value }, trip)
  }
  function askToDelete(kind: 'trip' | 'family', id: string, name: string) { setError(''); setConfirmationText(''); setForm(null); setDeleteTarget({ kind, id, name }) }
  async function confirmDelete() {
    if (!deleteTarget || confirmationText !== deleteTarget.name || busy) return
    const target = deleteTarget
    await run(async () => {
      if (target.kind === 'trip') {
        const { count, error } = await db!.from('trips').delete({ count: 'exact' }).eq('id', target.id)
        if (error) throw error
        if (count !== 1) throw new Error('Trip could not be deleted. Check that you are a group admin.')
        setTripId(null); setView('trips'); await loadFamily()
      } else {
        const { count, error } = await db!.from('family_spaces').delete({ count: 'exact' }).eq('id', target.id)
        if (error) throw error
        if (count !== 1) throw new Error('Group could not be deleted. Check that you are a group admin and that the new database migration was applied.')
        setTripId(null); setMembers([]); setTrips([]); setInvites([]); setInviteUrl(''); setView('trips'); await loadFamilies()
      }
      setDeleteTarget(null)
    })
  }

  if (!ready) return <div className="center-state">Loading your trips…</div>
  if (!configured) return <div className="setup-screen"><div className="brand-mark">✳</div><h1>Gather & Go</h1><p>Set up your Supabase project to start planning.</p><div className="setup-card">Copy <code>.env.example</code> to <code>.env</code>, add the project URL and publishable key, then run <code>npm run dev</code>. See <code>README.md</code> for the database and Google sign-in steps.</div></div>
  if (!user) return <div className="auth-page"><div className="auth-art"><span className="art-sun"/><span className="art-hill hill-one"/><span className="art-hill hill-two"/><div className="art-stamp">THE BEST PLANS<br/>ARE MADE TOGETHER</div></div><div className="auth-copy"><div className="brand"><span className="brand-mark">✳</span> Gather & Go</div><div className="auth-content"><span className="eyebrow">YOUR NEXT CHAPTER STARTS HERE</span><h1>Every trip,<br/><em>together.</em></h1><p>A simple shared home for the places you’re going, the plans you’ve made, and all the little details in between.</p><button className="button primary auth-button" onClick={() => run(async () => { const { error } = await db!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}${location.pathname}` } }); if (error) throw error })}><span className="google-g">G</span> Continue with Google <ArrowRight size={18}/></button>{pendingInvite && <p className="invite-hint">Sign in to join your group.</p>}</div><div className="auth-foot">LESS LOGISTICS. MORE MEMORIES.</div></div></div>
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">✳</span> Gather & Go</div>
      <div className="sidebar-nav">
        <div className="side-section">YOUR GROUP</div>
        <GroupSwitcher groups={families} selectedId={familyId} onSelect={setFamilyId}/>
        <button className="side-link side-subaction" onClick={() => setCreatingFamily(true)}><Plus size={17}/> Create group</button>
        <div className="side-section side-section-trips">TRAVEL</div>
        <button className={`side-link ${view === 'trips' ? 'active' : ''}`} onClick={() => setView('trips')}><CalendarDays size={19}/> All trips</button>
        {canEdit && <button className="side-link side-add-trip" onClick={() => openForm('trip')}><Plus size={19}/> Add trip</button>}
        <button className={`side-link ${view === 'family' ? 'active' : ''}`} onClick={() => setView('family')}><Users size={19}/> Group settings</button>
      </div>
      {user && <div className="sidebar-bottom"><div className="avatar">{(user.user_metadata?.full_name || user.email || 'U').slice(0, 1).toUpperCase()}</div><div className="user-text"><strong>{user.user_metadata?.full_name || 'Traveler'}</strong><small>{user.email}</small></div><button className="icon-button" title="Sign out" onClick={() => db!.auth.signOut()}><LogOut size={18}/></button></div>}
    </aside>
    <main className="main"><header className="mobile-head"><div className="brand"><span className="brand-mark">✳</span> Gather & Go</div><span className="mobile-group-name">{family?.name}</span><button className="icon-button" onClick={() => setShowMenu(!showMenu)} aria-label="Open menu"><Menu/></button></header>
      {showMenu && <nav className="mobile-menu" aria-label="Mobile navigation"><span className="mobile-menu-label">SWITCH GROUP</span><div className="mobile-group-list">{families.map(f => <button key={f.id} className={f.id === familyId ? 'selected' : ''} onClick={() => { setFamilyId(f.id); setShowMenu(false) }}><span className="group-avatar">{f.name.slice(0, 1).toUpperCase()}</span><span>{f.name}</span>{f.id === familyId && <Check size={15}/>}</button>)}</div><button onClick={() => { setCreatingFamily(true); setShowMenu(false) }}>+ Create group</button><div className="mobile-menu-divider"/><button onClick={() => { setView('trips'); setShowMenu(false) }}>All trips</button>{canEdit && <button onClick={() => { openForm('trip'); setShowMenu(false) }}>+ Add trip</button>}<button onClick={() => { setView('family'); setShowMenu(false) }}>Group settings</button><button onClick={() => db!.auth.signOut()}>Sign out</button></nav>}
      {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss"><X size={17}/></button></div>}
      {!familiesLoaded ? <div className="center-state">Loading your groups…</div> : !family || creatingFamily ? <><EmptyFamily busy={busy} onCreate={createFamily}/>{creatingFamily && <button className="text-button" style={{display:'flex',margin:'0 auto'}} onClick={() => setCreatingFamily(false)}>Back to my group</button>}</> : <>
        {view === 'trips' && <div className="page board-page">
          <div className="board-heading"><div><span className="eyebrow">{family.name.toUpperCase()}</span><h1>Your trips</h1><p>A place for every idea, reservation, and day away together.</p></div><span className="board-heading-mark">✳</span></div>
          <div className="board-layout"><div className="board-list">
            {(['in_progress', 'planned', 'planning', 'complete'] as TripStatus[]).map((status, sectionIndex) => {
              const listed = trips.filter(t => tripStatus(t, nowIso) === status)
              if (!listed.length && status !== 'planning') return null
              return <section className="trip-section" key={status}><div className="section-title"><h2>{statusLabel(status)}</h2><span>{listed.length} {listed.length === 1 ? 'trip' : 'trips'}</span></div><div className="trip-grid">{listed.map((t, i) => <TripCard key={t.id} trip={t} status={status} index={sectionIndex + i} onClick={() => openTrip(t)}/>)}{status === 'planning' && !listed.length && <div className="board-empty"><span>✧</span><div><strong>No trips in planning</strong><p>That next idea can start whenever you’re ready.</p></div>{canEdit && <button className="text-button" onClick={() => openForm('trip')}>Add trip <ArrowRight size={15}/></button>}</div>}</div></section>
            })}
          </div><aside className="board-aside"><div className="board-stat"><span className="eyebrow">AT A GLANCE</span><strong>{trips.length.toString().padStart(2, '0')}</strong><span>{trips.length === 1 ? 'trip' : 'trips'} in {family.name}</span></div><div className="board-aside-row"><span>Still ahead</span><strong>{openTripCount}</strong></div><div className="board-aside-row"><span>Group members</span><strong>{members.length}</strong></div><div className="board-aside-divider"/>{nextDeparture ? <div className="board-next"><span className="eyebrow">NEXT DEPARTURE</span><strong>{nextDeparture.title}</strong><span>{dayLabel(nextDeparture.start_date!, { month: 'long', day: 'numeric', year: 'numeric' })}</span></div> : <div className="board-next"><span className="eyebrow">UP NEXT</span><strong>Room for a new adventure.</strong></div>}</aside></div>
        </div>}
        {view === 'trip' && trip && <div className="page trip-page trip-redesign">
          <div className="trip-breadcrumb"><button className="text-button" onClick={() => setView('trips')}><ArrowLeft size={16}/> Trips</button><span>/</span><span>{trip.title}</span></div>
          <div className="trip-header"><div className="trip-header-main"><span className="eyebrow">{family.name.toUpperCase()} · ITINERARY</span><h1>{trip.title}</h1><div className="trip-meta"><span><MapPin size={15}/>{trip.destination}</span><span><CalendarDays size={15}/>{trip.start_date && trip.end_date ? `${dayLabel(trip.start_date, { month: 'short', day: 'numeric' })} – ${dayLabel(trip.end_date, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Dates to be decided'}</span></div></div><div className="trip-actions">{canEdit && (currentTripStatus === 'planning' || currentTripStatus === 'planned') ? <select className={`status-select status-${currentTripStatus}`} aria-label="Before-trip stage" value={trip.planning_state} disabled={busy} onChange={e => changePlanningState(e.target.value as PlanningState)}><option value="planning">Planning</option><option value="planned">Planned</option></select> : <span className={`status-badge status-${currentTripStatus}`}>{statusLabel(currentTripStatus!)}</span>}<button className="button secondary" onClick={() => exportTrip(trip, items)}><Download size={16}/> Export</button>{canEdit && <button className="button secondary" onClick={() => openForm('trip', trip)}><Settings2 size={16}/> Edit</button>}{role === 'admin' && <button className="trip-delete" title="Delete trip" aria-label="Delete trip" onClick={() => askToDelete('trip', trip.id, trip.title)}><Trash2 size={17}/></button>}</div></div>
          {tripDays.length ? <div className="itinerary-layout"><div className="itinerary-top"><div><span className="eyebrow">DAY BY DAY</span><h2>The itinerary</h2></div>{tripDays.includes(tripToday) && <button className="text-button" onClick={() => setDay(tripToday)}>Today <ArrowRight size={16}/></button>}</div><div className="day-scroll day-strip">{tripDays.map((d, i) => <button key={d} className={`day-tab ${visibleDay === d ? 'selected' : ''}`} onClick={() => setDay(d)}><small>DAY {i + 1}</small><strong>{dayLabel(d, { weekday: 'short', day: 'numeric' })}</strong><span>{dayLabel(d, { month: 'short' })}</span></button>)}</div><div className="selected-day"><div><span className="eyebrow">{visibleDay === tripToday ? 'TODAY' : `DAY ${tripDays.indexOf(visibleDay) + 1}`}</span><h2>{dayLabel(visibleDay)}</h2><p>{dayItems.length === 0 ? 'No plans yet' : `${dayItems.length} ${dayItems.length === 1 ? 'plan' : 'plans'} on this day`}</p></div>{canEdit && <button className="button primary" onClick={() => openForm('item')}><Plus size={17}/> Add plan</button>}</div><div className="timeline">{stays.map(i => <ItemCard key={i.id} item={i} trip={trip} onClick={() => setDetail(i)} stay/>)}{timed.map(i => <ItemCard key={i.id} item={i} trip={trip} onClick={() => setDetail(i)}/>)}{notes.map(i => <ItemCard key={i.id} item={i} trip={trip} onClick={() => setDetail(i)}/>)}{dayItems.length === 0 && <div className="empty-day"><h3>This day is open.</h3><p>Add a reservation, a meal, or just a note to keep everyone in sync.</p>{canEdit && <button className="text-button" onClick={() => openForm('item')}>Add the first plan <ArrowRight size={16}/></button>}</div>}</div></div> : <div className="empty-day no-dates"><h3>Start with the dates.</h3><p>Once you set travel dates, the day-by-day itinerary will appear here.</p>{canEdit && <button className="button primary" onClick={() => openForm('trip', trip)}>Add dates <ArrowRight size={16}/></button>}</div>}
        </div>}
        {view === 'family' && <div className="page family-page"><span className="eyebrow">BETTER TOGETHER</span><h1>Group settings</h1><p className="page-sub">The people making memories with you.</p><div className="settings-grid"><section className="panel"><div className="panel-heading"><div><h2>Members</h2><p>Everyone here can see this group’s trips.</p></div><span className="count-pill">{members.length}</span></div><div className="member-list">{members.map(m => <div className="member" key={m.user_id}><div className="avatar">{(m.display_name || m.email || 'U').slice(0, 1).toUpperCase()}</div><div className="member-name"><strong>{m.display_name || m.email || 'Group member'} {m.user_id === user.id && <small>(you)</small>}</strong><span>{m.email}</span></div>{role === 'admin' && m.user_id !== user.id ? <select className="role-select" value={m.role} onChange={e => run(async () => { if (e.target.value === 'remove' && !confirm('Remove this member from the group?')) return; const { error } = await db!.rpc('set_member_role', { p_family_id: familyId, p_user_id: m.user_id, p_role: e.target.value }); if (error) throw error; await loadFamily() })}><option value="admin">Admin</option><option value="editor">Editor</option><option value="viewer">Viewer</option><option value="remove">Remove</option></select> : <span className="role-pill">{m.role}</span>}</div>)}</div></section><section className="panel invite-panel"><div className="invite-icon"><Users size={23}/></div><h2>Bring everyone along</h2><p>Share an invitation link. It expires after 7 days and works once. They will sign in with Google to join.</p>{role === 'admin' ? <><label className="field-label">Invite as</label><select className="input" value={inviteRole} onChange={e => setInviteRole(e.target.value as Role)}><option value="editor">Editor — can plan trips</option><option value="viewer">Viewer — can view trips</option><option value="admin">Admin — can manage group</option></select><button className="button primary full" disabled={busy} onClick={createInvite}><Plus size={17}/> Create invite link</button>{inviteUrl && <div className="invite-link"><input readOnly value={inviteUrl} aria-label="Invitation link"/><button title="Copy link" onClick={() => navigator.clipboard.writeText(inviteUrl)}><Copy size={17}/></button></div>}<div className="invite-list">{invites.map(i => <div key={i.id}><span>{i.role} · {i.used_at ? 'Used' : i.revoked_at ? 'Revoked' : new Date(i.expires_at) < new Date() ? 'Expired' : 'Expires ' + dayLabel(i.expires_at.slice(0, 10), { month: 'short', day: 'numeric' })}</span>{!i.used_at && !i.revoked_at && <button onClick={() => run(async () => { const { error } = await db!.rpc('revoke_invitation', { p_invitation_id: i.id }); if (error) throw error; await loadInvites() })}>Revoke</button>}</div>)}</div></> : <div className="quiet-note">Ask an admin to invite someone new.</div>}</section></div><div className="role-note"><ShieldCheck size={18}/><span><strong>How access works:</strong> Admins manage members and invites. Editors plan and edit trips. Viewers can explore every trip in this space.</span></div><button className="text-button create-another" onClick={() => setCreatingFamily(true)}>+ Create another group</button></div>}
        {view === 'family' && role === 'admin' && <div className="page delete-family-area"><section className="panel danger-panel"><div><span className="eyebrow">DANGER ZONE</span><h2>Delete this group</h2><p>This permanently removes {family.name}, its members, trips, plans, and unused invitations for everyone.</p></div><button className="button danger" onClick={() => askToDelete('family', family.id, family.name)}><Trash2 size={16}/> Delete group</button></section></div>}
      </>}
    </main>
    {form === 'trip' && familyId && <TripForm initial={editTrip} familyId={familyId} groups={tripFormGroups} busy={busy} onClose={() => setForm(null)} onSave={payload => saveTrip(payload, editTrip)} onDelete={editTrip && role === 'admin' ? () => askToDelete('trip', editTrip.id, editTrip.title) : undefined}/>}
    {form === 'item' && trip && <ItemForm initial={editItem} trip={trip} defaultDay={visibleDay} busy={busy} onClose={() => setForm(null)} onSave={payload => run(async () => { const q = editItem ? db!.from('itinerary_items').update(payload).eq('id', editItem.id) : db!.from('itinerary_items').insert({ ...payload, trip_id: trip.id }); const { error } = await q; if (error) throw error; await loadItems(trip.id); const savedDay = payload.start_at ? dateInZone(payload.start_at, payload.start_time_zone || trip.time_zone) : payload.day_date; if (savedDay) setDay(savedDay); setForm(null); setDetail(null) })}/>}
    {detail && trip && <div className="modal-backdrop" onMouseDown={() => setDetail(null)}><div className="modal detail-modal" onMouseDown={e => e.stopPropagation()}><button className="modal-close" onClick={() => setDetail(null)} aria-label="Close"><X/></button><span className="eyebrow">{kindLabel(detail.kind).toUpperCase()}</span><h2>{detail.title}</h2><div className="detail-rows">{detail.start_at && <div><Clock3 size={18}/><span><strong>Starts</strong>{dayLabel(dateInZone(detail.start_at, detail.start_time_zone || trip.time_zone))}, {timeInZone(detail.start_at, detail.start_time_zone || trip.time_zone)} · {detail.start_time_zone || trip.time_zone}</span></div>}{detail.end_at && <div><Clock3 size={18}/><span><strong>Ends</strong>{dayLabel(dateInZone(detail.end_at, detail.end_time_zone || detail.start_time_zone || trip.time_zone))}, {timeInZone(detail.end_at, detail.end_time_zone || detail.start_time_zone || trip.time_zone)} · {detail.end_time_zone || detail.start_time_zone || trip.time_zone}</span></div>}{detail.day_date && <div><CalendarDays size={18}/><span><strong>Day</strong>{dayLabel(detail.day_date)}</span></div>}{detail.location && <div><MapPin size={18}/><span><strong>Location</strong>{detail.location}</span></div>}{detail.end_location && <div><MapPin size={18}/><span><strong>Arrival / destination</strong>{detail.end_location}</span></div>}{detail.confirmation && <div><Check size={18}/><span><strong>Confirmation</strong>{detail.confirmation}</span></div>}{detail.notes && <div><MoreHorizontal size={18}/><span><strong>Notes</strong>{detail.notes}</span></div>}{Object.entries(detail.details || {}).filter(([key, value]) => key in detailLabels && value != null && value !== '' && !(key === 'end_date' && detail.end_at)).map(([key, value]) => <div key={key}><MoreHorizontal size={18}/><span><strong>{key === 'end_date' && detail.kind === 'lodging' ? 'Checkout day' : detailLabels[key]}</strong>{key === 'end_date' ? dayLabel(String(value)) : String(value)}</span></div>)}</div>{safeLink(detail.link) && <a className="button secondary full" target="_blank" rel="noopener noreferrer" href={safeLink(detail.link)!}>Open booking link <ExternalLink size={16}/></a>}{canEdit && <div className="detail-actions"><button className="button primary" onClick={() => { openForm('item', detail); setDetail(null) }}>Edit plan</button><button className="button danger" onClick={() => { if (confirm('Delete this plan?')) run(async () => { const { error } = await db!.from('itinerary_items').delete().eq('id', detail.id); if (error) throw error; await loadItems(trip.id); setDetail(null) }) }}><Trash2 size={16}/> Delete</button></div>}</div></div>}
    {deleteTarget && <div className="modal-backdrop" onMouseDown={() => { if (!busy) setDeleteTarget(null) }}><div className="modal delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title" onMouseDown={e => e.stopPropagation()}><button className="modal-close" onClick={() => setDeleteTarget(null)} disabled={busy} aria-label="Close"><X/></button><span className="eyebrow">PERMANENT DELETION</span><h2 id="delete-title">Delete {deleteTarget.kind === 'trip' ? 'trip' : 'group'}?</h2><p>{deleteTarget.kind === 'trip' ? 'This removes the trip and all its plans for everyone in the group.' : 'This removes the group, every trip and plan in it, members, and invitations for everyone.'}</p><label className="field-label" htmlFor="delete-confirmation">Type <strong>{deleteTarget.name}</strong> to confirm</label><input id="delete-confirmation" className="input" autoFocus value={confirmationText} onChange={e => setConfirmationText(e.target.value)} autoComplete="off"/>{error && <p className="delete-error" role="alert">{error}</p>}<div className="delete-actions"><button className="button secondary" onClick={() => setDeleteTarget(null)} disabled={busy}>Cancel</button><button className="button danger" onClick={confirmDelete} disabled={busy || confirmationText !== deleteTarget.name}><Trash2 size={16}/>{busy ? 'Deleting…' : `Delete ${deleteTarget.kind === 'family' ? 'group' : 'trip'}`}</button></div></div></div>}
  </div>
}

function GroupSwitcher({ groups, selectedId, onSelect }: { groups: Family[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const selected = groups.find(group => group.id === selectedId)

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
    const onPointerDown = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); triggerRef.current?.focus() } }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onEscape)
    return () => { document.removeEventListener('pointerdown', onPointerDown); document.removeEventListener('keydown', onEscape) }
  }, [open])

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const options = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') || [])
    if (!options.length) return
    const current = options.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
    options[next]?.focus()
  }

  return <div className="group-switcher" ref={rootRef}>
    <button ref={triggerRef} type="button" className={`group-trigger ${open ? 'open' : ''}`} aria-label="Switch group" aria-haspopup="menu" aria-expanded={open} aria-controls="group-switch-menu" disabled={!groups.length} onClick={() => setOpen(!open)} onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true) } }}><span className="family-dot"/><span className="group-trigger-name">{selected?.name || 'Choose a group'}</span><ChevronDown size={16}/></button>
    {open && <div ref={menuRef} id="group-switch-menu" className="group-switch-menu" role="menu" aria-label="Groups" onKeyDown={onMenuKeyDown}><div className="group-switch-heading">SWITCH GROUP</div>{groups.map(group => <button key={group.id} type="button" role="menuitemradio" aria-checked={group.id === selectedId} className={`group-option ${group.id === selectedId ? 'selected' : ''}`} onClick={() => { onSelect(group.id); setOpen(false); triggerRef.current?.focus() }}><span className="group-avatar">{group.name.slice(0, 1).toUpperCase()}</span><span className="group-option-name">{group.name}</span>{group.id === selectedId && <Check size={16}/>}</button>)}</div>}
  </div>
}

function EmptyFamily({ busy, onCreate }: { busy: boolean; onCreate: (name: string) => void }) {
  const [name, setName] = useState('')
  return <div className="first-family"><div className="first-icon">✳</div><span className="eyebrow">LET’S GET STARTED</span><h1>Make a group for your people.</h1><p>Plan with family, friends, or anyone traveling together. Each group has its own trips and members.</p><form onSubmit={e => { e.preventDefault(); if (name.trim()) onCreate(name.trim()) }}><label className="field-label">Group name</label><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. The weekend crew" required maxLength={80}/><button className="button primary full" disabled={busy}>Create group <ArrowRight size={17}/></button></form></div>
}
function TripCard({ trip, status, index, onClick }: { trip: Trip; status: TripStatus; index: number; onClick: () => void }) {
  return <button className={`trip-card color-${index % 4}`} onClick={onClick}>
    <div className="card-art"><div className="card-orbit"/><div className="card-sun"/><div className="card-land"/></div>
    <div className="card-body"><div className="card-topline"><span className={`status-badge status-${status}`}>{statusLabel(status)}</span><span className="card-date">{trip.start_date && trip.end_date ? `${dayLabel(trip.start_date, { month: 'short', day: 'numeric' })} – ${dayLabel(trip.end_date, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Dates to be decided'}</span></div><h3>{trip.title}</h3><div className="card-bottom"><span><MapPin size={14}/>{trip.destination}</span><ArrowRight size={17}/></div></div>
  </button>
}
function ItemCard({ item, trip, onClick, stay = false }: { item: Item; trip: Trip; onClick: () => void; stay?: boolean }) {
  const zone = item.start_time_zone || trip.time_zone
  const time = item.start_at ? timeInZone(item.start_at, zone) : stay ? 'STAY' : 'ANYTIME'
  const extra = item.details || {}
  const hint = item.location || (typeof extra.provider === 'string' ? extra.provider : null) || (typeof extra.cuisine === 'string' ? extra.cuisine : null) || item.notes?.slice(0, 80) || 'Open details'
  const overnight = item.end_at && item.start_at && ['flight', 'train', 'transport'].includes(item.kind) && dateInZone(item.end_at, item.end_time_zone || zone) !== dateInZone(item.start_at, zone)
  return <button className={`item-card ${stay ? 'stay-card' : ''}`} onClick={onClick}><div className="item-time">{time}</div><div className={`item-icon kind-${item.kind}`}>{kindIcon(item.kind)}</div><div className="item-main"><small>{kindLabel(item.kind)}{overnight ? ' · Overnight' : ''}</small><strong>{item.title}</strong><span>{hint}</span></div><ArrowRight className="item-arrow" size={17}/></button>
}
function TripForm({ initial, familyId, groups, busy, onClose, onSave, onDelete }: { initial: Trip | null; familyId: string; groups: Family[]; busy: boolean; onClose: () => void; onSave: (value: Partial<Trip>) => void; onDelete?: () => void }) {
  const [title, setTitle] = useState(initial?.title || '')
  const [destination, setDestination] = useState(initial?.destination || '')
  const [groupId, setGroupId] = useState(initial?.family_id || familyId)
  const [planningState, setPlanningState] = useState<PlanningState>(initial?.planning_state || 'planning')
  const [start, setStart] = useState(initial?.start_date || '')
  const [end, setEnd] = useState(initial?.end_date || '')
  const [zone, setZone] = useState(initial?.time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (Boolean(start) !== Boolean(end)) { alert('Enter both trip dates, or leave both blank.'); return }
    if (start && end && end < start) { alert('End date must be after start date.'); return }
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }) } catch { alert('Enter a valid time zone, such as Europe/Lisbon.'); return }
    onSave({ title: title.trim(), destination: destination.trim(), family_id: groupId, planning_state: planningState, start_date: start || null, end_date: end || null, time_zone: zone })
  }
  return <div className="modal-backdrop" onMouseDown={onClose}><form className="modal" onMouseDown={e => e.stopPropagation()} onSubmit={submit}><button type="button" className="modal-close" onClick={onClose} aria-label="Close"><X/></button><span className="eyebrow">{initial ? 'UPDATE YOUR TRIP' : 'A NEW TRIP'}</span><h2>{initial ? 'Edit trip' : 'Where are we going?'}</h2><label className="field-label">Trip name</label><input className="input" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Summer in Portugal" required maxLength={120}/><label className="field-label">Destination</label><input className="input" value={destination} onChange={e => setDestination(e.target.value)} placeholder="e.g. Lisbon, Portugal" required maxLength={160}/><div className="form-row"><div><label className="field-label">Group</label><select className="input" value={groupId} onChange={e => setGroupId(e.target.value)}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div><div><label className="field-label">Before-trip stage</label><select className="input" value={planningState} onChange={e => setPlanningState(e.target.value as PlanningState)}><option value="planning">Planning</option><option value="planned">Planned (confirmed)</option></select></div></div><div className="form-row"><div><label className="field-label">Start date <small>(optional)</small></label><input className="input" type="date" value={start} onChange={e => setStart(e.target.value)} /></div><div><label className="field-label">End date <small>(optional)</small></label><input className="input" type="date" min={start || undefined} value={end} onChange={e => setEnd(e.target.value)} /></div></div><p className="field-help">In progress appears on the start date. Complete appears after the end date, using the trip time zone.</p><label className="field-label">Home time zone</label><input className="input" value={zone} onChange={e => setZone(e.target.value)} list="time-zones" required/><datalist id="time-zones">{Intl.supportedValuesOf('timeZone').map(z => <option key={z} value={z}/>)}</datalist><p className="field-help">Use a time zone like Europe/Lisbon. Individual bookings can use their own local time zones.</p><button className="button primary full" disabled={busy}>{initial ? 'Save changes' : 'Create trip'} <ArrowRight size={17}/></button>{onDelete && <button className="text-button delete-link" type="button" onClick={onDelete}>Delete trip</button>}</form></div>
}
function ItemForm({ initial, trip, defaultDay, busy, onClose, onSave }: { initial: Item | null; trip: Trip; defaultDay: string; busy: boolean; onClose: () => void; onSave: (value: Partial<Item>) => void }) {
  const details = initial?.details || {}
  const initialZone = initial?.start_time_zone || trip.time_zone
  const initialEndZone = initial?.end_time_zone || initialZone
  const startLocal = localInput(initial?.start_at || null, initialZone)
  const endLocal = localInput(initial?.end_at || null, initialEndZone)
  const [kind, setKind] = useState<Kind>(initial?.kind || 'activity')
  const [title, setTitle] = useState(initial?.title || '')
  const [day, setDay] = useState(startLocal.slice(0, 10) || initial?.day_date || defaultDay)
  const [time, setTime] = useState(startLocal.slice(11, 16))
  const [endDay, setEndDay] = useState(endLocal.slice(0, 10) || (typeof details.end_date === 'string' ? details.end_date : ''))
  const [endTime, setEndTime] = useState(endLocal.slice(11, 16))
  const [startZone, setStartZone] = useState(initialZone)
  const [endZone, setEndZone] = useState(initialEndZone)
  const [location, setLocation] = useState(initial?.location || '')
  const [endLocation, setEndLocation] = useState(initial?.end_location || '')
  const [confirmation, setConfirmation] = useState(initial?.confirmation || '')
  const [link, setLink] = useState(initial?.link || '')
  const [notes, setNotes] = useState(initial?.notes || '')
  const [provider, setProvider] = useState(typeof details.provider === 'string' ? details.provider : '')
  const [cuisine, setCuisine] = useState(typeof details.cuisine === 'string' ? details.cuisine : '')
  const [partySize, setPartySize] = useState(details.party_size != null ? String(details.party_size) : '')
  const [room, setRoom] = useState(typeof details.room === 'string' ? details.room : '')
  const [category, setCategory] = useState(typeof details.category === 'string' ? details.category : '')
  const [showMore, setShowMore] = useState(Boolean(initial && (initial.location || initial.end_location || initial.confirmation || initial.link || initial.notes || initial.end_at || initial.details && Object.values(initial.details).some(Boolean))))
  const transport = kind === 'flight' || kind === 'train' || kind === 'transport'
  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (endDay && endDay < day) { alert('End date must be on or after the start date.'); return }
    if (endTime && !time) { alert('Add a start time before adding an end time.'); return }
    if (link && !safeLink(link)) { alert('Use a full http or https booking link.'); return }
    let startAt: string | null
    let endAt: string | null
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: startZone })
      new Intl.DateTimeFormat('en-US', { timeZone: endZone })
      startAt = time ? zonedIso(`${day}T${time}`, startZone) : null
      endAt = endTime ? zonedIso(`${endDay || day}T${endTime}`, endZone) : null
    } catch { alert('Enter a valid time zone, such as Asia/Kolkata.'); return }
    if (startAt && endAt && endAt < startAt) { alert('End time must be after start time.'); return }
    onSave({
      kind, title: title.trim(), start_at: startAt, end_at: endAt,
      day_date: startAt ? null : day,
      start_time_zone: startAt ? startZone : null,
      end_time_zone: endAt ? endZone : null,
      location: location.trim() || null,
      end_location: transport ? endLocation.trim() || null : null,
      confirmation: confirmation.trim() || null,
      link: link.trim() || null, notes: notes.trim() || null,
      details: { ...details, end_date: endDay || null, provider: transport ? provider.trim() || null : null,
        cuisine: kind === 'food' ? cuisine.trim() || null : null,
        party_size: kind === 'food' && partySize ? Number(partySize) : null,
        room: kind === 'lodging' ? room.trim() || null : null,
        category: kind === 'activity' ? category.trim() || null : null },
    })
  }
  return <div className="modal-backdrop" onMouseDown={onClose}><form className="modal item-form quick-form" onMouseDown={e => e.stopPropagation()} onSubmit={submit}>
    <button type="button" className="modal-close" onClick={onClose} aria-label="Close"><X/></button>
    <span className="eyebrow">{initial ? 'EDIT PLAN' : 'ADD A PLAN'}</span><h2>{initial ? 'Update the details' : 'Keep the day moving.'}</h2>
    <p className="form-intro">Start with what you know. Everything else can wait.</p>
    <label className="field-label">What kind of plan?</label><div className="kind-grid">{kinds.map(k => <button type="button" key={k.value} className={kind === k.value ? 'chosen' : ''} onClick={() => setKind(k.value)}><span>{k.icon}</span>{k.label}</button>)}</div>
    <label className="field-label">Name</label><input className="input" value={title} onChange={e => setTitle(e.target.value)} placeholder={kind === 'food' ? 'e.g. Lunch at Idrees Biryani' : kind === 'lodging' ? 'e.g. Casa Azul' : kind === 'flight' ? 'e.g. Flight to Lucknow' : 'e.g. Visit the old town'} required maxLength={160}/>
    <div className="form-row"><div><label className="field-label">Day</label><input className="input" type="date" value={day} onChange={e => setDay(e.target.value)} required/></div><div><label className="field-label">Time <small>(optional)</small></label><input className="input" type="time" value={time} onChange={e => setTime(e.target.value)}/></div></div>
    <button type="button" className="more-toggle" aria-expanded={showMore} onClick={() => setShowMore(!showMore)}><span>{showMore ? 'Hide' : 'Add'} more details</span><ChevronDown size={17}/></button>
    {showMore && <div className="extra-fields">
      <div className="form-row"><div><label className="field-label">{kind === 'lodging' ? 'Checkout day' : 'End day'} <small>(optional)</small></label><input className="input" type="date" min={day} value={endDay} onChange={e => setEndDay(e.target.value)}/></div><div><label className="field-label">End time <small>(optional)</small></label><input className="input" type="time" value={endTime} onChange={e => setEndTime(e.target.value)}/></div></div>
      <label className="field-label">{transport ? 'Departure location' : kind === 'food' ? 'Restaurant or address' : 'Location'}</label><input className="input" value={location} onChange={e => setLocation(e.target.value)} placeholder="Place or address" maxLength={250}/>
      {transport && <><label className="field-label">Arrival location</label><input className="input" value={endLocation} onChange={e => setEndLocation(e.target.value)} placeholder="Station or airport" maxLength={250}/></>}
      {transport && <><label className="field-label">Airline or operator</label><input className="input" value={provider} onChange={e => setProvider(e.target.value)} placeholder="Optional" maxLength={120}/></>}
      {kind === 'food' && <div className="form-row"><div><label className="field-label">Cuisine</label><input className="input" value={cuisine} onChange={e => setCuisine(e.target.value)} placeholder="Optional" maxLength={80}/></div><div><label className="field-label">Party size</label><input className="input" type="number" min="1" max="99" value={partySize} onChange={e => setPartySize(e.target.value)} placeholder="Optional"/></div></div>}
      {kind === 'lodging' && <><label className="field-label">Room or unit</label><input className="input" value={room} onChange={e => setRoom(e.target.value)} placeholder="Optional" maxLength={100}/></>}
      {kind === 'activity' && <><label className="field-label">Category</label><input className="input" value={category} onChange={e => setCategory(e.target.value)} placeholder="Optional" maxLength={80}/></>}
      <div className="form-row"><div><label className="field-label">Start time zone</label><input className="input" list="item-zones" value={startZone} onChange={e => setStartZone(e.target.value)}/></div><div><label className="field-label">End time zone</label><input className="input" list="item-zones" value={endZone} onChange={e => setEndZone(e.target.value)}/></div></div><datalist id="item-zones">{Intl.supportedValuesOf('timeZone').map(z => <option key={z} value={z}/>)}</datalist>
      <div className="form-row"><div><label className="field-label">Confirmation number</label><input className="input" value={confirmation} onChange={e => setConfirmation(e.target.value)} placeholder="Optional" maxLength={120}/></div><div><label className="field-label">Booking link</label><input className="input" type="url" value={link} onChange={e => setLink(e.target.value)} placeholder="https://"/></div></div>
      <label className="field-label">Notes</label><textarea className="input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Anything useful to remember…" rows={3}/>
    </div>}
    <button className="button primary full" disabled={busy}>{busy ? 'Saving…' : 'Save plan'} <ArrowRight size={17}/></button>
  </form></div>
}

function ThemeShell() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#141b18' : '#f8f7f3')
  }, [theme])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const onSystemChange = () => { if (!localStorage.getItem('gather-go-theme')) setTheme(media.matches ? 'dark' : 'light') }
    const onStorageChange = (event: StorageEvent) => { if (event.key === 'gather-go-theme') setTheme(event.newValue === 'dark' ? 'dark' : event.newValue === 'light' ? 'light' : media.matches ? 'dark' : 'light') }
    media.addEventListener('change', onSystemChange)
    window.addEventListener('storage', onStorageChange)
    return () => { media.removeEventListener('change', onSystemChange); window.removeEventListener('storage', onStorageChange) }
  }, [])
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark'
    localStorage.setItem('gather-go-theme', next)
    setTheme(next)
  }
  return <><App/><button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} aria-pressed={theme === 'dark'}>{theme === 'dark' ? <Sun size={17}/> : <Moon size={17}/>}<span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span></button></>
}

createRoot(document.getElementById('root')!).render(<ThemeShell/>)
