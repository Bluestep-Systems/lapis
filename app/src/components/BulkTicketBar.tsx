import { useEffect, useState } from 'react'
import {
  updateTicket, setTicketPeople, ApiError,
  TICKET_STATUSES, TICKET_PRIORITIES,
  type Ticket, type TicketFieldKey, type User,
} from '../api'
import { loadUsers } from './UserPicker'

/*
 * Change many tickets at once: the bar that appears above the board once rows are ticked.
 *
 * Every control starts on "No change", and only the ones moved off it are written. That is
 * the whole safety model: picking a priority for forty tickets must not also quietly reset
 * their owners, so an untouched control sends nothing at all rather than its current value.
 *
 * There is no bulk endpoint. Each ticket goes through the same two actions a single cell
 * edit uses (`updateTicket` for status/priority/estimate/due, `setTicketPeople` for the two
 * owners), so a bulk change obeys exactly the rules a one-off change does, and a ticket the
 * endpoint refuses is reported by number instead of failing the rest. A few run at a time:
 * enough to be quick on a 50-row triage, few enough not to hammer the Maestro.
 */

const KEEP = '__keep'
const PARALLEL = 4

type Mode = 'keep' | 'set' | 'clear'

export interface BulkFailure { ticket: Ticket; message: string }

/** "No change" / "Clear" / everyone on the roster, for one owner role. */
function PeopleSelect({ id, value, onChange, users, disabled }: {
  id: string
  value: string
  onChange: (v: string) => void
  users: User[]
  disabled: boolean
}) {
  return (
    <select id={id} value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
      <option value={KEEP}>No change</option>
      <option value="">— Nobody (clear) —</option>
      {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  )
}

export default function BulkTicketBar({ tickets, listIdOf, onTicket, onFinished, onClear, onRunning }: {
  /** The ticked tickets that are on screen right now: what Apply acts on. */
  tickets: Ticket[]
  listIdOf: (t: Ticket) => string
  /** Fold one fresh ticket back into the caller's copy. */
  onTicket: (t: Ticket) => void
  /** Called once with what failed (empty when everything landed) and how many changed. */
  onFinished: (failed: BulkFailure[], updated: number) => void
  onClear: () => void
  onRunning: (running: boolean) => void
}) {
  const [status, setStatus] = useState(KEEP)
  const [priority, setPriority] = useState(KEEP)
  const [accountable, setAccountable] = useState(KEEP)
  const [responsible, setResponsible] = useState(KEEP)
  const [estMode, setEstMode] = useState<Mode>('keep')
  const [est, setEst] = useState('')
  const [dueMode, setDueMode] = useState<Mode>('keep')
  const [due, setDue] = useState('')
  const [users, setUsers] = useState<User[]>([])
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const running = progress !== null

  useEffect(() => {
    let live = true
    loadUsers().then(rows => { if (live) setUsers(rows) }).catch(() => {})
    return () => { live = false }
  }, [])

  const fields: Partial<Record<TicketFieldKey, string>> = {}
  if (status !== KEEP) fields.status = status
  if (priority !== KEEP) fields.priority = priority
  if (estMode === 'clear') fields.estHours = ''
  if (estMode === 'set' && est.trim()) fields.estHours = est.trim()
  if (dueMode === 'clear') fields.dueDate = ''
  if (dueMode === 'set' && due) fields.dueDate = due

  const people: { accountableId?: string; responsibleId?: string } = {}
  if (accountable !== KEEP) people.accountableId = accountable
  if (responsible !== KEEP) people.responsibleId = responsible

  const hasFields = Object.keys(fields).length > 0
  const hasPeople = Object.keys(people).length > 0
  const changes = Object.keys(fields).length + Object.keys(people).length
  // A "Set to…" with nothing typed yet is not a change, but it is not finished either.
  const incomplete = (estMode === 'set' && !est.trim()) || (dueMode === 'set' && !due)

  function reset() {
    setStatus(KEEP); setPriority(KEEP); setAccountable(KEEP); setResponsible(KEEP)
    setEstMode('keep'); setEst(''); setDueMode('keep'); setDue('')
  }

  async function apply() {
    if (running || !changes || incomplete || !tickets.length) return
    const queue = tickets.slice()
    const total = queue.length
    const failed: BulkFailure[] = []
    let done = 0
    let updated = 0
    setProgress({ done: 0, total })
    onRunning(true)

    const one = async (t: Ticket) => {
      try {
        const on = { listId: listIdOf(t), entryId: t.entryId }
        let fresh: Ticket | null = null
        if (hasFields) fresh = await updateTicket(on.listId, on.entryId, fields)
        if (hasPeople) fresh = await setTicketPeople(on, people)
        if (fresh) onTicket(fresh)
        updated++
      } catch (err) {
        failed.push({ ticket: t, message: err instanceof ApiError ? err.message : String(err) })
      } finally {
        done++
        setProgress({ done, total })
      }
    }

    const worker = async () => {
      for (let t = queue.shift(); t; t = queue.shift()) await one(t)
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, worker))

    setProgress(null)
    onRunning(false)
    if (!failed.length) reset()
    onFinished(failed, updated)
  }

  const n = tickets.length
  const label = running
    ? `Updating ${progress!.done} of ${progress!.total}…`
    : `Apply to ${n} ticket${n === 1 ? '' : 's'}`

  return (
    <div className="bulkbar" role="region" aria-label="Change the selected tickets">
      <div className="bulkbar__head">
        <strong>{n} selected</strong>
        <span className="muted">Only the fields you change are written.</span>
        <button type="button" className="bulkbar__x" onClick={onClear} disabled={running}>
          Clear selection
        </button>
      </div>

      <div className="bulkbar__grid">
        <div className="ef">
          <label htmlFor="bk-status">Status</label>
          <select id="bk-status" value={status} disabled={running} onChange={e => setStatus(e.target.value)}>
            <option value={KEEP}>No change</option>
            {TICKET_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        <div className="ef">
          <label htmlFor="bk-priority">Priority</label>
          <select id="bk-priority" value={priority} disabled={running} onChange={e => setPriority(e.target.value)}>
            <option value={KEEP}>No change</option>
            <option value="">(not set)</option>
            {TICKET_PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>

        <div className="ef">
          <label htmlFor="bk-acc">Accountable</label>
          <PeopleSelect id="bk-acc" value={accountable} onChange={setAccountable} users={users} disabled={running} />
        </div>

        <div className="ef">
          <label htmlFor="bk-resp">Responsible</label>
          <PeopleSelect id="bk-resp" value={responsible} onChange={setResponsible} users={users} disabled={running} />
        </div>

        <div className="ef">
          <label htmlFor="bk-est">Estimated hours</label>
          <div className="bulkbar__pair">
            <select id="bk-est" value={estMode} disabled={running} onChange={e => setEstMode(e.target.value as Mode)}>
              <option value="keep">No change</option>
              <option value="set">Set to…</option>
              <option value="clear">Clear</option>
            </select>
            {estMode === 'set' && (
              <input type="number" step="0.25" min="0" max="10000" value={est} autoFocus
                aria-label="Estimated hours for every selected ticket" disabled={running}
                onChange={e => setEst(e.target.value)} />
            )}
          </div>
        </div>

        <div className="ef">
          <label htmlFor="bk-due">Due date</label>
          <div className="bulkbar__pair">
            <select id="bk-due" value={dueMode} disabled={running} onChange={e => setDueMode(e.target.value as Mode)}>
              <option value="keep">No change</option>
              <option value="set">Set to…</option>
              <option value="clear">Clear</option>
            </select>
            {dueMode === 'set' && (
              <input type="date" value={due} aria-label="Due date for every selected ticket"
                disabled={running} onChange={e => setDue(e.target.value)} />
            )}
          </div>
        </div>
      </div>

      <div className="bulkbar__foot">
        <span className="editcard__status">
          {running
            ? 'Leave this tab open until it finishes.'
            : changes
              ? `${changes} change${changes === 1 ? '' : 's'} to each ticket.`
              : 'Pick at least one change.'}
        </span>
        {changes > 0 && !running && (
          <button type="button" className="btn btn--ghost" onClick={reset}>Reset</button>
        )}
        <button type="button" className="btn" onClick={apply} disabled={running || !changes || incomplete || !n}>
          {label}
        </button>
      </div>
    </div>
  )
}
