import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  addTicket, updateTicket, setTicketPeople, ApiError, formatHours, wesleyStatus,
  getActiveTicketTemplates, applyTicketTemplate,
  TICKET_STATUSES, TICKET_PRIORITIES, TICKET_TABS, TICKET_GROUP_ORDER, PRIORITY_RANK,
  type List, type Ticket, type TicketFieldKey,
  type TemplatePickerRow, type ApplyPlan, type ApplyResult,
} from '../api'
import { htmlToText } from '../lib/html'
import UserPicker from './UserPicker'
import BulkTicketBar, { type BulkFailure } from './BulkTicketBar'
import { useSession } from '../session'

/** Where a ticket lives. The number is the shareable form; the entry id is the fallback. */
export const ticketPath = (t: Ticket): string =>
  `/tickets/${t.ticketNumber === null ? t.entryId : t.ticketNumber}`

/*
 * A ticket opens in its own tab.
 *
 * The board is a place you work FROM rather than a step on the way to one ticket: you are
 * triaging a list, and following a link in place costs the row you were reading plus the
 * tab, filter and search that surfaced it. Coming back then means rebuilding all of it.
 *
 * `rel="noopener"` because target="_blank" otherwise hands the new document a live
 * `window.opener` handle back into this one.
 */
const NEW_TAB = { target: '_blank', rel: 'noopener' } as const

/*
 * The ticket board for one list: the Cobalt port of beh's "Clickup Killer".
 *
 * Deliberately the same shape as that tool: Open / Ready / Current / Completed
 * tabs over the same status vocabulary, a table grouped by status (only when a
 * tab holds more than one), each group sorted by priority, and a search plus
 * filter row above it.
 *
 * One difference, and it's an improvement rather than a shortcut: beh fetches per
 * tab and asks the server for counts separately. A Cobalt list is small and comes
 * back in a single `tickets` call, so tabs, counts and filters are all computed
 * here: four round trips become one, and switching tabs is instant.
 *
 * The board owns the table and the create form. A ticket itself is a PAGE, at
 * /tickets/<number>, so it can be linked to and sent to someone. A row is a real
 * link, which also means middle-click and "open in new tab" work.
 */

/**
 * Only the fields the create form collects; the rest are set from the ticket page.
 *
 * Sprint is not among them any more. A sprint is planned on the sprint board, against
 * a roster and a capacity: typing one here was a way to put work into a week without
 * ever looking at whether the week had room for it.
 */
type NewDraft = Pick<Record<TicketFieldKey, string>, 'title' | 'status' | 'priority' | 'dueDate'>
  & { accountableId: string; responsibleId: string }

const EMPTY_DRAFT: NewDraft = {
  title: '', status: 'Open', priority: 'Normal', dueDate: '',
  accountableId: '', responsibleId: '',
}

/** Which tab a status belongs to: beh's `tabOf`, unchanged. */
function tabOf(status: string): string {
  for (const t of TICKET_TABS) if ((t.statuses as readonly string[]).indexOf(status || 'Open') >= 0) return t.key
  return 'open'
}

function byPriority(a: Ticket, b: Ticket): number {
  return (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0)
}

/*
 * ── Editing from the board ────────────────────────────────────────────────────────
 *
 * Triage is the job this table exists for, and until now it could only move a status.
 * Everything else - who owns it, how urgent it is, how big it is - meant opening the
 * ticket, and the whole point of a board is deciding those things across a stack of work
 * rather than one row at a time.
 *
 * CLICK TO EDIT, one cell at a time, rather than a control permanently in every cell.
 * Two reasons, and the second is the one that decided it:
 *
 *  1. The read view carries meaning that a row of dropdowns would erase. An empty
 *     priority cell means nobody triaged this - see the note on the priority cell below -
 *     and a select showing "(none)" reads as a judgement instead of a gap.
 *  2. The board renders every row it is given, and the Completed tab on the all-lists
 *     board is ~5,300 of them. Four permanent selects per row is tens of thousands of
 *     option elements; a button is a fraction of that, and only the cell you clicked
 *     becomes a control.
 */
type EditCol = 'priority' | 'accountable' | 'responsible' | 'est'

/** Which cell is open, or saving. One string so only ever one cell is either. */
const cellKey = (entryId: string, col: EditCol): string => entryId + ':' + col

/**
 * The read half of an editable cell: identical to the static cell it replaces until
 * you point at it.
 *
 * Full-width and full-height so an EMPTY cell is still a target. Untriaged priority
 * deliberately renders nothing at all, and a button sized to its contents would make the
 * one field most worth setting the one field you cannot click.
 */
function CellBtn({ label, editable, empty, onOpen, children }: {
  label: string
  editable: boolean
  /** Nothing visible in this cell, so CSS can offer a hover-only target marker. */
  empty?: boolean
  onOpen: () => void
  children: React.ReactNode
}) {
  if (!editable) return <>{children}</>
  return (
    <button
      type="button"
      className="cellbtn"
      data-empty={empty ? '' : undefined}
      title={label}
      onClick={onOpen}
    >
      {children}
      <span className="visually-hidden">{label}</span>
    </button>
  )
}

/*
 * The estimate is the one editable cell without a fixed vocabulary, so it needs a draft.
 * A select commits the instant you pick; a number is half-typed for as long as it takes
 * to type it, and saving per keystroke would write 5, then 5.2, then 5.25.
 *
 * Enter and blur commit, Escape abandons. Blur COMMITS here rather than cancelling,
 * because clicking away from a number you just typed reads as "done" - the opposite of
 * the selects, where the click that changes the value is itself the commit.
 */
function EstEditor({ initial, saving, onSave, onCancel }: {
  initial: number | null
  saving: boolean
  onSave: (value: string) => void
  onCancel: () => void
}) {
  const was = initial === null ? '' : String(initial)
  const [text, setText] = useState(was)
  // Blur fires again while the editor unmounts after a commit. Without this the save
  // runs twice - harmless for an idempotent write, but it double-reports and can race
  // the fresh ticket back over itself.
  const settled = useRef(false)

  const finish = (save: boolean) => {
    if (settled.current) return
    settled.current = true
    const next = text.trim()
    if (save && next !== was) onSave(next)
    else onCancel()
  }

  return (
    <input
      type="number"
      className="cellin cellin--n"
      step="0.25"
      min="0"
      max="10000"
      value={text}
      autoFocus
      disabled={saving}
      aria-label="Estimated hours"
      onChange={e => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true) }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
      }}
    />
  )
}

/*
 * What the table is stacked by.
 *
 * `status` is the board's native shape: In Review on top, Open at the bottom, because
 * the question is "what needs a person". `list` answers a different question - "where
 * does each client stand" - and only exists on the all-lists board, where there is more
 * than one list to stack by. In list mode the List column is redundant with the group
 * header, so it gives way to a Status column: the information swaps places rather than
 * being lost.
 */
export type GroupBy = 'status' | 'list'

export default function TicketBoard({
  list, tickets, onChanged, onTicket, spansLists = false,
  groupBy = 'status', onGroupBy, listNoun = 'List',
}: {
  list: List
  tickets: Ticket[]
  onChanged: () => void
  /** Replace one ticket in the caller's copy, from an action's fresh reply. */
  onTicket: (t: Ticket) => void
  /*
   * True when `tickets` comes from more than one list, as on the all-lists board.
   *
   * Two things change. A List column appears, because "#1204 Med pass report" means
   * nothing without knowing whose it is. And creating is withdrawn: a new ticket needs
   * ONE target list, and picking it for you from a mixed board would be a guess about
   * whose backlog just grew.
   *
   * Writes to an EXISTING ticket still work, because a ticket carries its own `listId`.
   */
  spansLists?: boolean
  /** Stack by status (default) or by list. Only honoured when `spansLists`. */
  groupBy?: GroupBy
  /** Offered as a toggle when present and `spansLists`; the caller owns the choice. */
  onGroupBy?: (g: GroupBy) => void
  /** What a list is called on this board: "Client" on the client tab, "List" elsewhere. */
  listNoun?: string
}) {
  // A single-list board has one list, so there is nothing to group by but status.
  const byList = spansLists && groupBy === 'list'
  /*
   * Engineers, Client Success and Leadership work tickets. Sales and Accounting read them
   * Sales for context before a call, Accounting for the hours behind a bill, and must
   * not be able to move somebody else's work. The board is the same board either way; it
   * just loses the controls that write.
   */
  const { can } = useSession()
  const mayEdit = can('editTickets')
  const navigate = useNavigate()
  const [tab, setTab] = useState('open')
  const [search, setSearch] = useState('')
  const [fStatus, setFStatus] = useState('')
  const [fPriority, setFPriority] = useState('')
  const [fResponsible, setFResponsible] = useState('')
  const [fAccountable, setFAccountable] = useState('')
  const [fSprint, setFSprint] = useState('')
  const [fRoadblock, setFRoadblock] = useState('')
  const [fDue, setFDue] = useState('')
  const [fTime, setFTime] = useState('')
  // Applying a template: the picker, the server's dry-run plan, and the outcome.
  const [applying, setApplying] = useState(false)
  const [templates, setTemplates] = useState<TemplatePickerRow[] | null>(null)
  const [tplId, setTplId] = useState('')
  const [tplTitle, setTplTitle] = useState('')
  const [tplAcc, setTplAcc] = useState('')
  const [tplResp, setTplResp] = useState('')
  const [plan, setPlan] = useState<ApplyPlan | null>(null)
  const [tplResult, setTplResult] = useState<ApplyResult | null>(null)
  const [tplBusy, setTplBusy] = useState(false)
  const [tplError, setTplError] = useState('')
  /*
   * Open by default on the all-lists board, closed on one client's.
   *
   * Those are different jobs. Across 59 lists you arrived to narrow something down, so
   * hiding the controls behind a button costs a click every time. On one client's 23
   * tickets you can see the whole board, and eight selects above it would be the biggest
   * thing on the page.
   */
  const [showFilters, setShowFilters] = useState(spansLists)

  // Asked once per mount rather than assumed: an org with no integration key should
  // not be shown a door that opens onto an error.
  const [wesleyAvailable, setWesleyAvailable] = useState(false)
  useEffect(() => {
    let live = true
    wesleyStatus()
      .then(s => { if (live) setWesleyAvailable(!!s.available) })
      .catch(() => { if (live) setWesleyAvailable(false) })
    return () => { live = false }
  }, [])

  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState<NewDraft>(EMPTY_DRAFT)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')

  /*
   * Inline editing, as two keys rather than two booleans: only one cell can be open and
   * only one can be in flight, so a pair of `entryId:col` strings says which without a
   * per-row map to keep in step with 5,000 rows.
   *
   * `saving` is separate from the board-wide `busy` on purpose. `busy` belongs to the
   * create form and locks the board; a cell save should grey out that one cell and leave
   * the rest of the table usable, because triage is a sequence of small edits and waiting
   * for each one to land before starting the next is the thing this feature is for.
   */
  const [editCell, setEditCell] = useState('')
  const [savingCell, setSavingCell] = useState('')

  /*
   * Bulk selection: ticked rows, by entry id.
   *
   * The bulk bar acts only on ticked rows that are ON SCREEN (`pickedRows` below), never
   * on the raw set. A tick survives a filter change so narrowing and widening again does
   * not lose work, but a row hidden by a filter must not be changed by a button whose
   * count you can see. Changing tab clears the set outright: a different tab is a
   * different job.
   */
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const lastPicked = useRef('')
  const [bulkRunning, setBulkRunning] = useState(false)
  const [bulkFailed, setBulkFailed] = useState<BulkFailure[]>([])

  const counts = useMemo(() => {
    const c: Record<string, number> = { open: 0, ready: 0, current: 0, completed: 0 }
    for (const t of tickets) c[tabOf(t.status)] = (c[tabOf(t.status)] || 0) + 1
    return c
  }, [tickets])

  /*
   * Filter options come from the tickets ON THIS BOARD, not from a fixed list of staff.
   *
   * A roster would offer names with nothing behind them, so every empty result reads as a
   * possible bug rather than an answered question. Built from the data, a filter can only
   * ever narrow to something - and on the all-lists board that means the people who
   * actually appear across 5,939 tickets, not the 9 who have Cobalt user records.
   */
  const people = useMemo(() => {
    const acc = new Set<string>()
    const res = new Set<string>()
    for (const t of tickets) {
      if (t.accountableName) acc.add(t.accountableName)
      // The retired free-text owner counts as a responsible name here: on an imported
      // ticket it is the only record of who had it.
      const r = t.responsibleName || t.assignee
      if (r) res.add(r)
    }
    const sort = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b))
    return { accountable: sort(acc), responsible: sort(res) }
  }, [tickets])

  /** Sprints present, highest first: the current one is the one you want at the top. */
  const sprints = useMemo(() => {
    const s = new Set<string>()
    for (const t of tickets) if (t.sprint) s.add(t.sprint)
    return [...s].sort((a, b) => Number(b) - Number(a))
  }, [tickets])

  const activeFilters = [
    fStatus, fPriority, fResponsible, fAccountable, fSprint, fRoadblock, fDue, fTime,
  ].filter(Boolean).length

  const clearFilters = () => {
    setFStatus(''); setFPriority(''); setFResponsible(''); setFAccountable('')
    setFSprint(''); setFRoadblock(''); setFDue(''); setFTime('')
  }

  /** Today as yyyy-mm-dd, to compare against a stored date string without parsing it. */
  const today = useMemo(() => {
    const d = new Date()
    const p2 = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  }, [])

  const weekOut = useMemo(() => {
    const d = new Date()
    d.setDate(d.getDate() + 7)
    const p2 = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  }, [])

  const visible = useMemo(() => {
    const q = search.toLowerCase().trim()
    return tickets.filter(t => {
      if (tabOf(t.status) !== tab) return false
      if (fStatus && t.status !== fStatus) return false
      if (fPriority && t.priority !== fPriority) return false

      const resp = t.responsibleName || t.assignee
      if (fResponsible === '__none' && resp) return false
      if (fResponsible && fResponsible !== '__none' && resp !== fResponsible) return false

      if (fAccountable === '__none' && t.accountableName) return false
      if (fAccountable && fAccountable !== '__none' && t.accountableName !== fAccountable) return false

      if (fSprint === '__none' && t.sprint) return false
      if (fSprint && fSprint !== '__none' && t.sprint !== fSprint) return false

      if (fRoadblock === 'yes' && !t.roadblocked) return false
      if (fRoadblock === 'no' && t.roadblocked) return false

      /*
       * Dates compare as strings, deliberately: they are stored yyyy-mm-dd, which sorts
       * lexicographically, so this needs no Date parsing and cannot pick up a timezone.
       */
      if (fDue === '__none' && t.dueDate) return false
      if (fDue === 'overdue' && !(t.dueDate && t.dueDate < today)) return false
      if (fDue === 'today' && t.dueDate !== today) return false
      if (fDue === 'week' && !(t.dueDate && t.dueDate >= today && t.dueDate <= weekOut)) return false

      const logged = Number(t.loggedHours) || 0
      const est = t.estHours === null ? null : Number(t.estHours)
      if (fTime === 'noest' && est !== null) return false
      if (fTime === 'logged' && logged <= 0) return false
      if (fTime === 'nologged' && logged > 0) return false
      // Over estimate only means something when there IS one to be over.
      if (fTime === 'over' && !(est !== null && est > 0 && logged > est)) return false
      if (!q) return true
      // Details is markup: search its text, so a query can't match a tag name. The
      // retired free-text assignee stays searchable so an old ticket still turns up
      // under the name it was originally filed against.
      const haystack = [
        t.title, t.responsibleName, t.accountableName, t.assignee,
        t.sprint && ('sprint ' + t.sprint), htmlToText(t.details), t.roadblockReason,
      ]
      if (t.ticketNumber !== null) haystack.push(`#${t.ticketNumber}`)
      return haystack.some(v => (v || '').toLowerCase().includes(q))
    })
  }, [
    tickets, tab, search, fStatus, fPriority, fResponsible, fAccountable,
    fSprint, fRoadblock, fDue, fTime, today, weekOut,
  ])

  // -- subtasks on the board ------------------------------------------------
  //
  // The board is a list of jobs, not a list of steps. A ticket broken into eight chunks
  // would otherwise push everything else off the screen and count itself nine times, so
  // children fold into their parent and the parent carries a 3/5 chip you can open.
  //
  // Folded only when the PARENT is also visible in this tab and filter. A subtask whose
  // parent is filtered away stands on its own with a crumb back: the alternative is
  // work vanishing from a board because of where its parent happens to sit, which is
  // exactly the bug this is meant to avoid.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  // Sourced from every ticket on the list, not from `visible`: expanding #42 should show
  // all five of its subtasks, including the two that are done and the one in another tab.
  const childrenOf = useMemo(() => {
    const map: Record<string, Ticket[]> = {}
    for (const t of tickets) {
      if (!t.isSubtask || !t.parentId) continue
      if (!map[t.parentId]) map[t.parentId] = []
      map[t.parentId].push(t)
    }
    for (const key of Object.keys(map)) map[key].sort(byPriority)
    return map
  }, [tickets])

  const visibleIds = useMemo(() => {
    const ids: Record<string, true> = {}
    for (const t of visible) ids[t.entryId] = true
    return ids
  }, [visible])

  const rows = useMemo(
    () => visible.filter(t => !(t.isSubtask && visibleIds[t.parentId])),
    [visible, visibleIds],
  )

  /*
   * One group shape for both modes: `status` is set in status mode, `list` in list mode,
   * and a lone unlabelled group when there is nothing to stack by.
   */
  type Group = {
    key: string
    status: string
    list: { id: string; name: string; clientId: string } | null
    rows: Ticket[]
  }

  /** Status order then priority, so a client's group reads top-down like the board does. */
  const byStatusThenPriority = (a: Ticket, b: Ticket): number => {
    const sa = TICKET_GROUP_ORDER.indexOf(a.status || 'Open')
    const sb = TICKET_GROUP_ORDER.indexOf(b.status || 'Open')
    if (sa !== sb) return sa - sb
    return byPriority(a, b)
  }

  const groups = useMemo((): Group[] => {
    if (byList) {
      // Alphabetical by the name the group header shows, so a client is where you would
      // look for it rather than wherever its list id happened to sort.
      const seen: Record<string, Group> = {}
      for (const t of rows) {
        const id = t.listId || ''
        if (!seen[id]) {
          seen[id] = {
            key: 'list:' + id, status: '',
            list: { id, name: t.clientName || t.listName || '(no list)', clientId: t.clientId || '' },
            rows: [],
          }
        }
        seen[id].rows.push(t)
      }
      const out = Object.values(seen)
      for (const g of out) g.rows.sort(byStatusThenPriority)
      return out.sort((a, b) => a.list!.name.localeCompare(b.list!.name))
    }
    // Group by status only when the tab holds more than one: beh's rule exactly.
    const present = TICKET_GROUP_ORDER.filter(s => rows.some(t => (t.status || 'Open') === s))
    if (present.length <= 1) {
      return [{ key: '_all', status: '', list: null, rows: rows.slice().sort(byPriority) }]
    }
    return present.map(status => ({
      key: 'status:' + status, status, list: null,
      rows: rows.filter(t => (t.status || 'Open') === status).sort(byPriority),
    }))
  }, [rows, byList])

  /** Every row as rendered, top to bottom: what shift-click ranges and select-all walk. */
  const order = useMemo(() => {
    const out: Ticket[] = []
    for (const g of groups) {
      for (const t of g.rows) {
        out.push(t)
        if (expanded[t.entryId]) for (const k of childrenOf[t.entryId] || []) out.push(k)
      }
    }
    return out
  }, [groups, expanded, childrenOf])

  const pickedRows = useMemo(() => order.filter(t => picked.has(t.entryId)), [order, picked])
  const allPicked = order.length > 0 && pickedRows.length === order.length

  /** Tick or untick some rows. */
  function setPicks(ids: string[], on: boolean) {
    setPicked(prev => {
      const next = new Set(prev)
      for (const id of ids) { if (on) next.add(id); else next.delete(id) }
      return next
    })
  }

  /** One row's box. Shift-click ticks (or unticks) everything since the last box clicked. */
  function pickRow(t: Ticket, on: boolean, shift: boolean) {
    const from = shift && lastPicked.current ? order.findIndex(r => r.entryId === lastPicked.current) : -1
    const to = order.findIndex(r => r.entryId === t.entryId)
    if (from >= 0 && to >= 0) {
      const [a, b] = from < to ? [from, to] : [to, from]
      setPicks(order.slice(a, b + 1).map(r => r.entryId), on)
    } else {
      setPicks([t.entryId], on)
    }
    lastPicked.current = t.entryId
  }

  function clearPicks() {
    setPicked(new Set())
    lastPicked.current = ''
    setBulkFailed([])
  }

  function bulkFinished(failed: BulkFailure[], updated: number) {
    setBulkFailed(failed)
    // Keep only what failed ticked, so a retry is one click on the same bar.
    setPicked(new Set(failed.map(f => f.ticket.entryId)))
    setFailure('')
    setNotice(failed.length
      ? `Updated ${updated} ticket${updated === 1 ? '' : 's'}; ${failed.length} could not be changed (still selected).`
      : `Updated ${updated} ticket${updated === 1 ? '' : 's'}.`)
  }

  function openNew() {
    setCreating(true)
    setDraft({ ...EMPTY_DRAFT, status: TICKET_TABS.find(t => t.key === tab)?.statuses[0] || 'Open' })
    setFailure(''); setNotice('')
  }

  /*
   * ── Apply a template ──────────────────────────────────────────────────────
   *
   * Two steps on purpose. Picking a template fetches a DRY RUN, and the plan that
   * comes back is what gets rendered: the count in "create 31 tickets" is the
   * server's own, computed by the same code that will do the work, so the
   * confirmation can never promise a different shape from what arrives. The
   * browser deliberately does not flatten the tree itself.
   */
  function openTemplates() {
    setApplying(true)
    setTplError(''); setTplResult(null); setPlan(null); setTplId('')
    setFailure(''); setNotice('')
    if (templates === null) {
      getActiveTicketTemplates()
        .then(r => setTemplates(r.rows || []))
        .catch(e => setTplError(e instanceof ApiError ? e.message : String(e)))
    }
  }

  function pickTemplate(entryId: string) {
    setTplId(entryId)
    setPlan(null); setTplError(''); setTplResult(null)
    if (!entryId) return
    setTplBusy(true)
    applyTicketTemplate({ listId: list.id, entryId, dryRun: true })
      .then(r => {
        if (r.plan) { setPlan(r.plan); setTplTitle(r.plan.parentTitle) }
      })
      .catch(e => setTplError(e instanceof ApiError ? e.message : String(e)))
      .finally(() => setTplBusy(false))
  }

  function runApply() {
    if (!tplId || tplBusy) return
    setTplBusy(true); setTplError('')
    applyTicketTemplate({
      listId: list.id,
      entryId: tplId,
      title: tplTitle.trim() || undefined,
      accountableId: tplAcc || undefined,
      responsibleId: tplResp || undefined,
    })
      .then(r => {
        setTplResult(r as ApplyResult)
        onChanged()
      })
      .catch(e => setTplError(e instanceof ApiError ? e.message : String(e)))
      .finally(() => setTplBusy(false))
  }

  function create() {
    if (busy) return
    if (!draft.title.trim()) { setFailure('A ticket needs a title.'); return }
    setBusy(true); setFailure('')

    // Send only what was filled in, so a blank field never overwrites a default. The
    // two owners travel separately: the endpoint resolves them against the user list
    // rather than writing what the browser sent straight through.
    const { accountableId, responsibleId, ...rest } = draft
    const fields: Partial<Record<TicketFieldKey, string>> = {}
    for (const k of Object.keys(rest) as (keyof typeof rest)[]) {
      if (rest[k].trim()) fields[k] = rest[k].trim()
    }
    const people: { accountableId?: string; responsibleId?: string } = {}
    if (accountableId) people.accountableId = accountableId
    if (responsibleId) people.responsibleId = responsibleId

    addTicket(list.id, fields, people)
      .then(created => {
        setCreating(false)
        onChanged()
        // Straight into the new ticket: the form collects only the essentials, and the
        // description is the reason you were adding it.
        navigate(ticketPath(created))
      })
      .catch(err => setFailure(err instanceof ApiError ? err.message : String(err)))
      .finally(() => setBusy(false))
  }

  /**
   * The list to write a ticket to: its OWN, not the board's.
   *
   * On a single-list board these are the same. On the all-lists board they are not, and
   * using the board's id would move a status on the wrong list - silently, since the
   * endpoint would simply not find that entry there.
   */
  const listIdOf = (t: Ticket): string => t.listId || list.id

  /**
   * Run one cell's write and fold the fresh ticket back into the caller's copy.
   *
   * Every path closes the editor, including a failure. The alternative - hold the cell
   * open on error so the value can be corrected - sounds kinder but leaves a control
   * showing a value the server rejected, which reads as saved. The row reverts to what
   * is actually stored and the reason goes in the error line above the table.
   */
  function saveCell(t: Ticket, col: EditCol, run: () => Promise<Ticket>, done: string) {
    const key = cellKey(t.entryId, col)
    setSavingCell(key); setFailure(''); setNotice('')
    run()
      .then(fresh => { onTicket(fresh); setNotice(done) })
      .catch(err => setFailure(err instanceof ApiError ? err.message : String(err)))
      .finally(() => { setSavingCell(''); setEditCell('') })
  }

  /** Who this ticket names for a role, written through the one action that owns both. */
  function savePeople(t: Ticket, col: 'accountable' | 'responsible', userId: string) {
    const people = col === 'accountable' ? { accountableId: userId } : { responsibleId: userId }
    const role = col === 'accountable' ? 'Accountable' : 'Responsible'
    saveCell(t, col, () => setTicketPeople({ listId: listIdOf(t), entryId: t.entryId }, people),
      userId ? role + ' updated.' : role + ' cleared.')
  }

  /** Move a ticket's status straight from its row, without opening it. */
  function quickStatus(t: Ticket, status: string) {
    if (busy || bulkRunning || !mayEdit) return
    setBusy(true); setFailure(''); setNotice('')
    updateTicket(listIdOf(t), t.entryId, { status })
      .then(fresh => { onTicket(fresh); setNotice(`Moved to ${status}.`) })
      .catch(err => setFailure(err instanceof ApiError ? err.message : String(err)))
      .finally(() => setBusy(false))
  }

  const dash = <span className="muted">-</span>

  /**
   * One row of the table: a top-level ticket, or one of its subtasks indented under it.
   *
   * The same renderer for both so a subtask is visibly the same KIND of thing as its
   * parent: same columns, same status control, its own link. That is the whole claim
   * being made about subtasks here, and a cut-down child row would quietly deny it.
   */
  function renderRow(t: Ticket, child: boolean, kids: Ticket[], open: boolean) {
    const est = t.estHours
    const logged = t.loggedHours || 0
    const over = est !== null && est > 0 && logged > est
    // A subtask rendered on its own, parent filtered out of this view: says whose it
    // is, so it never reads as an unrelated ticket that happens to be small.
    const strayFrom = !child && t.isSubtask && t.parentNumber !== null ? t.parentNumber : null

    return (
      <tr
        key={t.entryId}
        className={child ? 'rowlink rowlink--sub' : 'rowlink'}
        data-prio={t.priority}
        data-blocked={t.roadblocked ? '' : undefined}
        data-picked={picked.has(t.entryId) ? '' : undefined}
      >
        {mayEdit && (
          <td className="tickets__pick">
            <input
              type="checkbox"
              checked={picked.has(t.entryId)}
              disabled={bulkRunning}
              aria-label={`Select "${t.title}"`}
              onClick={e => pickRow(t, e.currentTarget.checked, e.shiftKey)}
              onChange={() => {}}
            />
          </td>
        )}
        <td className="tickets__num">
          {t.ticketNumber === null
            ? <span className="muted">-</span>
            : <Link className="tnum tnum--link" to={ticketPath(t)} {...NEW_TAB}>#{t.ticketNumber}</Link>}
        </td>
        <th scope="row">
          {child && <span className="subtee" aria-hidden="true">└</span>}
          {strayFrom !== null && (
            <Link className="subcrumb" to={`/tickets/${strayFrom}`} title="Its parent ticket" {...NEW_TAB}>
              #{strayFrom} ›
            </Link>
          )}
          {/* A real link: shareable, middle-clickable, and the browser
              shows where it goes. */}
          <Link className="rowlink__a" to={ticketPath(t)} {...NEW_TAB}>
            {t.title || <span className="muted">(untitled)</span>}
          </Link>

          {kids.length > 0 && (
            <button
              type="button"
              className="subtoggle"
              aria-expanded={open}
              title={open ? 'Hide subtasks' : 'Show subtasks'}
              onClick={() => setExpanded(e => ({ ...e, [t.entryId]: !e[t.entryId] }))}
            >
              <span className="subtoggle__caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
              {t.subtaskDone}/{t.subtaskCount}
              <span className="visually-hidden"> subtasks complete</span>
            </button>
          )}

          <span className="rowmarks">
            {t.roadblocked && (
              <span className="mark mark--block" title={t.roadblockReason || 'Roadblocked'}>
                blocked
              </span>
            )}
            {t.timerRunning && (
              <span className="mark mark--timer" title={`Timer running${t.timerBy ? ` for ${t.timerBy}` : ''}`}>
                timing
              </span>
            )}
            {t.attachments.length > 0 && (
              <span className="mark" title={`${t.attachments.length} attachment${t.attachments.length === 1 ? '' : 's'}`}>
                {t.attachments.length} file{t.attachments.length === 1 ? '' : 's'}
              </span>
            )}
          </span>
        </th>
        {/* Whose backlog this is. A client list links to the record; an internal one has
            no record to link to, so it reads as plain text rather than a dead link. */}
        {spansLists && !byList && (
          <td className="tickets__list" title={t.clientName || t.listName || ''}>
            {t.clientId
              ? <Link className="rowlink__a" to={`/clients/${t.clientId}/tickets`}>{t.clientName || t.listName}</Link>
              : <span className="muted">{t.listName || dash}</span>}
          </td>
        )}
        {/* Grouped by list, the status is no longer the group header, so it becomes a
            cell: the same pill the header used, in the slot the List column vacated. */}
        {byList && (
          <td className="tickets__status">
            <span className="pill" data-status={(t.status || 'Open').replace(/\s+/g, '')}>
              {t.status || 'Open'}
            </span>
          </td>
        )}
        {/* No priority means NO PILL - an empty cell, not the word "Normal".
            4,034 of these came in from ClickUp with no priority set, and the old
            `|| 'Normal'` fallback labelled every one of them Normal while colouring
            them grey, because `data-prio=""` matches no rule. That read as two kinds
            of Normal. "Nobody triaged this" and "someone judged this routine" are
            different facts and the board should not blur them. */}
        <td className="tickets__cell">
          {editCell === cellKey(t.entryId, 'priority') ? (
            <select
              className="cellin"
              autoFocus
              disabled={savingCell === cellKey(t.entryId, 'priority')}
              aria-label={`Priority for "${t.title}"`}
              value={t.priority || ''}
              onChange={e => saveCell(
                t, 'priority',
                () => updateTicket(listIdOf(t), t.entryId, { priority: e.target.value }),
                e.target.value ? `Priority set to ${e.target.value}.` : 'Priority cleared.',
              )}
              onBlur={() => setEditCell('')}
            >
              {/* "Not triaged" is a real option, not the absence of one: it has to be
                  possible to put a ticket BACK to untriaged, and an empty first option
                  with no label would read as a rendering fault. */}
              <option value="">(not set)</option>
              {TICKET_PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          ) : (
            <CellBtn
              label={t.priority ? 'Change the priority' : 'Set the priority'}
              editable={mayEdit}
              empty={!t.priority}
              onOpen={() => setEditCell(cellKey(t.entryId, 'priority'))}
            >
              {t.priority
                ? <span className="pill" data-prio={t.priority}>{t.priority}</span>
                : null}
            </CellBtn>
          )}
        </td>
        {/* Both owners, side by side. The PM answerable to the client and the engineer
            doing the work are different roles and frequently different people; showing
            only one meant guessing which question a blank was answering. */}
        <td className="tickets__who tickets__cell" title={t.accountableName || ''}>
          {editCell === cellKey(t.entryId, 'accountable') ? (
            <UserPicker
              value={t.accountableId}
              disabled={savingCell === cellKey(t.entryId, 'accountable')}
              ariaLabel={`Accountable for "${t.title}"`}
              className="cellin"
              autoFocus
              onBlur={() => setEditCell('')}
              onChange={id => savePeople(t, 'accountable', id)}
            />
          ) : (
            <CellBtn
              label={t.accountableName ? 'Change who is accountable' : 'Set who is accountable'}
              editable={mayEdit}
              onOpen={() => setEditCell(cellKey(t.entryId, 'accountable'))}
            >
              {t.accountableName || dash}
            </CellBtn>
          )}
        </td>
        <td className="tickets__who tickets__cell" title={t.responsibleName || t.assignee || ''}>
          {editCell === cellKey(t.entryId, 'responsible') ? (
            <UserPicker
              value={t.responsibleId}
              disabled={savingCell === cellKey(t.entryId, 'responsible')}
              ariaLabel={`Responsible for "${t.title}"`}
              className="cellin"
              autoFocus
              onBlur={() => setEditCell('')}
              onChange={id => savePeople(t, 'responsible', id)}
            />
          ) : (
            <CellBtn
              label={t.responsibleName ? 'Change who is responsible' : 'Set who is responsible'}
              editable={mayEdit}
              onOpen={() => setEditCell(cellKey(t.entryId, 'responsible'))}
            >
              {/* The retired free-text assignee still shows when nobody was ever picked,
                  so an old ticket reads sensibly - but it is not what gets edited. The
                  picker opens on `responsibleId`, which is empty, and choosing somebody
                  replaces the legacy string with a real person. */}
              {t.responsibleName || t.assignee || dash}
            </CellBtn>
          )}
        </td>
        {/* Logged / estimated. Only the ESTIMATE is editable here - logged hours are the
            sum of time entries and are changed by logging time, on the ticket page, where
            a date and a note go with them. Clicking anywhere in the cell edits the
            estimate, since it is the only half that can be typed. */}
        <td className="tickets__time tickets__cell">
          {editCell === cellKey(t.entryId, 'est') ? (
            <EstEditor
              initial={est}
              saving={savingCell === cellKey(t.entryId, 'est')}
              onCancel={() => setEditCell('')}
              onSave={value => saveCell(
                t, 'est',
                () => updateTicket(listIdOf(t), t.entryId, { estHours: value }),
                value ? `Estimate set to ${value}h.` : 'Estimate cleared.',
              )}
            />
          ) : (
            <CellBtn
              label={est === null ? 'Set the estimate' : 'Change the estimate'}
              editable={mayEdit}
              onOpen={() => setEditCell(cellKey(t.entryId, 'est'))}
            >
              {logged || est !== null ? (
                <span className="tvs" data-over={over ? '' : undefined}>
                  {logged ? formatHours(logged) : '0h'}
                  <span className="tvs__sep">/</span>
                  <span className="tvs__est">{est === null ? '-' : formatHours(est)}</span>
                </span>
              ) : dash}
            </CellBtn>
          )}
        </td>
        <td>{t.dueDate || dash}</td>
        <td className="tickets__move">
          <select
            aria-label={`Move "${t.title}" to another status`}
            value={t.status || 'Open'}
            disabled={busy || bulkRunning || !mayEdit}
            onChange={e => quickStatus(t, e.target.value)}
          >
            {TICKET_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </td>
      </tr>
    )
  }

  return (
    <section className="board2">
      <div className="board2__bar">
        <nav className="tabs" aria-label="Ticket status">
          {TICKET_TABS.map(t => (
            <button
              key={t.key}
              type="button"
              className="tab"
              data-on={t.key === tab ? '' : undefined}
              aria-current={t.key === tab ? 'true' : undefined}
              onClick={() => { setTab(t.key); setCreating(false); setFailure(''); clearPicks() }}
            >
              {t.label}
              <span className="tab__n">{counts[t.key] || 0}</span>
            </button>
          ))}
        </nav>
        {/* Both doors in ONE group, so the bar's space-between has exactly two children:
            tabs left, actions right. With three children the layout centres the middle
            one, which is how Ask Wesley ended up marooned in the middle of the screen.

            Two doors, and the guided one is deliberately the prominent one. Someone who
            knows exactly what they want types it; someone who would have written "the
            report is broken" gets interviewed into a request an engineer can act on.
            Hidden when Wesley has no key, so it never offers something that will fail. */}
        <div className="board2__acts">
          {wesleyAvailable && !spansLists && (
            <Link
              className="btn btn--iq"
              to={list.clientId ? `/clients/${list.clientId}/request` : `/request?listId=${list.id}`}
            >
              <span aria-hidden="true">✦</span> Ask Wesley
            </Link>
          )}
          {/* Applying needs a single target list, so the all-lists board does not offer
              it: there would be no answer to "which list do these thirty go on". */}
          {mayEdit && !spansLists && (
            <button type="button" className="btn btn--ghost" onClick={openTemplates}>
              <span aria-hidden="true">⧉</span> Apply template
            </button>
          )}
          {mayEdit && !spansLists && (
            <button type="button" className={wesleyAvailable ? 'btn btn--ghost' : 'btn'} onClick={openNew}>
              <span aria-hidden="true">+</span> New ticket
            </button>
          )}
        </div>
      </div>

      <div className="board2__tools">
        <input
          type="text"
          className="board2__search"
          placeholder="Search number, title, people, sprint, details…"
          value={search}
          autoComplete="off"
          onChange={e => setSearch(e.target.value)}
        />
        <button
          type="button"
          className="filter"
          data-on={showFilters || activeFilters ? '' : undefined}
          onClick={() => setShowFilters(v => !v)}
          aria-expanded={showFilters}
        >
          Filters{activeFilters ? <span className="filter__n">{activeFilters}</span> : null}
        </button>
        {/* Only where there is more than one list to stack by. A segmented pair rather
            than a dropdown: two options, and the current one should read as a position. */}
        {spansLists && onGroupBy && (
          <div className="seg" role="group" aria-label="Group tickets by">
            <span className="seg__label">Group</span>
            {([['status', 'Status'], ['list', listNoun]] as [GroupBy, string][]).map(([k, label]) => (
              <button
                key={k}
                type="button"
                data-on={groupBy === k ? '' : undefined}
                aria-pressed={groupBy === k}
                onClick={() => onGroupBy(k)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {showFilters && (
        <div className="board2__filters">
          <div className="ef">
            <label htmlFor="f-status">Status</label>
            <select id="f-status" value={fStatus} onChange={e => setFStatus(e.target.value)}>
              <option value="">Any status</option>
              {TICKET_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          <div className="ef">
            <label htmlFor="f-priority">Priority</label>
            <select id="f-priority" value={fPriority} onChange={e => setFPriority(e.target.value)}>
              <option value="">Any priority</option>
              {TICKET_PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>

          {/* Two people, two filters. "Who owns the client relationship for this" and
              "who is building it" are different questions, and on an imported backlog
              they very often have different answers. */}
          <div className="ef">
            <label htmlFor="f-accountable">Accountable</label>
            <select id="f-accountable" value={fAccountable} onChange={e => setFAccountable(e.target.value)}>
              <option value="">Anyone</option>
              <option value="__none">— nobody accountable —</option>
              {people.accountable.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>

          <div className="ef">
            <label htmlFor="f-responsible">Responsible</label>
            <select id="f-responsible" value={fResponsible} onChange={e => setFResponsible(e.target.value)}>
              <option value="">Anyone</option>
              <option value="__none">— unassigned —</option>
              {people.responsible.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>

          {sprints.length > 0 && (
            <div className="ef">
              <label htmlFor="f-sprint">Sprint</label>
              <select id="f-sprint" value={fSprint} onChange={e => setFSprint(e.target.value)}>
                <option value="">Any sprint</option>
                <option value="__none">— unplanned —</option>
                {sprints.map(s => <option key={s} value={s}>Sprint {s}</option>)}
              </select>
            </div>
          )}

          <div className="ef">
            <label htmlFor="f-roadblock">Roadblock</label>
            <select id="f-roadblock" value={fRoadblock} onChange={e => setFRoadblock(e.target.value)}>
              <option value="">Any</option>
              <option value="yes">Roadblocked only</option>
              <option value="no">Not roadblocked</option>
            </select>
          </div>

          <div className="ef">
            <label htmlFor="f-due">Due</label>
            <select id="f-due" value={fDue} onChange={e => setFDue(e.target.value)}>
              <option value="">Any date</option>
              <option value="overdue">Overdue</option>
              <option value="today">Due today</option>
              <option value="week">Due within 7 days</option>
              <option value="__none">— no due date —</option>
            </select>
          </div>

          <div className="ef">
            <label htmlFor="f-time">Time</label>
            <select id="f-time" value={fTime} onChange={e => setFTime(e.target.value)}>
              <option value="">Any</option>
              <option value="over">Over estimate</option>
              <option value="noest">No estimate</option>
              <option value="logged">Has hours logged</option>
              <option value="nologged">No hours logged</option>
            </select>
          </div>

          {activeFilters > 0 && (
            <div className="ef">
              <label>&nbsp;</label>
              <button type="button" className="btn btn--ghost" onClick={clearFilters}>
                Clear {activeFilters} filter{activeFilters === 1 ? '' : 's'}
              </button>
            </div>
          )}
        </div>
      )}

      {notice && <p className="board2__notice" role="status">{notice}</p>}
      {/* Board-level, not inside the create card. This used to render only there, which
          meant a rejected quick status move - and now any rejected cell edit - reverted
          the row and explained nothing. */}
      {failure && !creating && (
        <p className="board2__failure" role="alert">
          {failure}
          <button type="button" className="board2__failure-x" onClick={() => setFailure('')}
                  aria-label="Dismiss">×</button>
        </p>
      )}

      {mayEdit && pickedRows.length > 0 && (
        <BulkTicketBar
          tickets={pickedRows}
          listIdOf={listIdOf}
          onTicket={onTicket}
          onFinished={bulkFinished}
          onClear={clearPicks}
          onRunning={setBulkRunning}
        />
      )}
      {bulkFailed.length > 0 && (
        <div className="board2__failure" role="alert">
          <div>
            <strong>Not changed:</strong>
            <ul className="bulkfail">
              {bulkFailed.map(f => (
                <li key={f.ticket.entryId}>
                  {f.ticket.ticketNumber !== null ? '#' + f.ticket.ticketNumber + ' ' : ''}
                  {f.ticket.title} — <span className="muted">{f.message}</span>
                </li>
              ))}
            </ul>
          </div>
          <button type="button" className="board2__failure-x" onClick={() => setBulkFailed([])}
                  aria-label="Dismiss">×</button>
        </div>
      )}

      {/* Create collects only the essentials. Details, time, files and the roadblock all
          belong to a ticket that exists, so they live on the ticket's own page rather
          than making the first step longer than it needs to be. */}
      {creating && (
        <div className="editcard newclient">
          <div className="editcard__head">
            <h2>New ticket</h2>
            <p className="note">It gets the next number automatically. Open it afterwards to add detail.</p>
          </div>

          {failure && <p className="editcard__err" role="alert">{failure}</p>}

          <div className="efgrid">
            <div className="ef ef--wide">
              <label htmlFor="t-title">Title<span className="ef__req" aria-hidden="true">*</span></label>
              <input id="t-title" type="text" value={draft.title} autoFocus autoComplete="off"
                onChange={e => setDraft(d => ({ ...d, title: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter' && draft.title.trim()) create() }} />
            </div>
            <div className="ef">
              <label htmlFor="t-status">Status</label>
              <select id="t-status" value={draft.status} onChange={e => setDraft(d => ({ ...d, status: e.target.value }))}>
                {TICKET_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="ef">
              <label htmlFor="t-priority">Priority</label>
              <select id="t-priority" value={draft.priority} onChange={e => setDraft(d => ({ ...d, priority: e.target.value }))}>
                {TICKET_PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="ef">
              <label htmlFor="t-responsible">Responsible</label>
              <UserPicker
                id="t-responsible"
                value={draft.responsibleId}
                placeholder="Nobody yet"
                onChange={v => setDraft(d => ({ ...d, responsibleId: v }))}
              />
            </div>
            <div className="ef">
              <label htmlFor="t-accountable">Accountable</label>
              <UserPicker
                id="t-accountable"
                value={draft.accountableId}
                placeholder="Nobody yet"
                onChange={v => setDraft(d => ({ ...d, accountableId: v }))}
              />
            </div>
            <div className="ef">
              <label htmlFor="t-due">Due date</label>
              <input id="t-due" type="date" value={draft.dueDate}
                onChange={e => setDraft(d => ({ ...d, dueDate: e.target.value }))} />
            </div>
          </div>

          <div className="editcard__foot">
            <span className="editcard__status">
              {busy ? 'Adding…' : 'It gets the next number, then opens.'}
            </span>
            <button type="button" className="btn btn--ghost" onClick={() => { setCreating(false); setFailure('') }} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn" onClick={create} disabled={busy || !draft.title.trim()}>
              Add ticket
            </button>
          </div>
        </div>
      )}

      {applying && (
        <div className="editcard newclient">
          <div className="editcard__head">
            <h2>Apply a template</h2>
            <p className="note">
              Creates one parent ticket plus a subtask for every step. Steps inside a
              heading arrive as <code>Heading: Step</code> — a ticket carries one level
              of subtask, so the tree is flattened on the way in.
            </p>
          </div>

          {tplError && <p className="editcard__err" role="alert">{tplError}</p>}

          {/* ── the outcome, once it has run ── */}
          {tplResult ? (
            <>
              <p className="callout__title">
                Created #{tplResult.parent.ticketNumber} “{tplResult.parent.title}” with{' '}
                {tplResult.createdCount} subtask{tplResult.createdCount === 1 ? '' : 's'}
                {tplResult.failedCount ? ' — ' + tplResult.failedCount + ' could not be added' : ''}.
              </p>
              {/* A partial apply has to be visible: the endpoint reports per-leaf
                  failures rather than rolling back, so these are the rows to add by hand. */}
              {!!tplResult.failedCount && (
                <div className="callout">
                  <span className="callout__title">Not created</span>
                  <ul>
                    {tplResult.failed.map((f, i) => (
                      <li key={i}>{f.title} — <span className="muted">{f.detail}</span></li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="editcard__foot">
                <Link className="btn" to={ticketPath(tplResult.parent)}>Open the parent ticket</Link>
                <button type="button" className="btn btn--ghost"
                  onClick={() => { setApplying(false); setTplResult(null); setPlan(null); setTplId('') }}>
                  Done
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="efgrid">
                <div className="ef ef--wide">
                  <label htmlFor="tpl-pick">Template</label>
                  <select id="tpl-pick" value={tplId} onChange={e => pickTemplate(e.target.value)}>
                    <option value="">Choose a template…</option>
                    {(templates || []).map(t => (
                      <option key={t.entryId} value={t.entryId}>
                        {t.name} ({t.taskCount} ticket{t.taskCount === 1 ? '' : 's'})
                      </option>
                    ))}
                  </select>
                  {templates !== null && !templates.length && (
                    <span className="ef__hint">
                      No active templates yet. Leadership can build them in Settings → Templates.
                    </span>
                  )}
                </div>
              </div>

              {tplBusy && !plan && <p className="empty">Working out what this would create…</p>}

              {plan && (
                <>
                  <div className="efgrid">
                    <div className="ef ef--wide">
                      <label htmlFor="tpl-title">Parent ticket title</label>
                      <input id="tpl-title" type="text" value={tplTitle} autoComplete="off"
                        onChange={e => setTplTitle(e.target.value)} />
                      <span className="ef__hint">
                        Defaults to the template’s name. Worth naming the client.
                      </span>
                    </div>
                    <div className="ef">
                      <label htmlFor="tpl-resp">Responsible</label>
                      <UserPicker id="tpl-resp" value={tplResp} placeholder="Nobody yet"
                        onChange={setTplResp} />
                      <span className="ef__hint">Goes on the parent only.</span>
                    </div>
                    <div className="ef">
                      <label htmlFor="tpl-acc">Accountable</label>
                      <UserPicker id="tpl-acc" value={tplAcc} placeholder="Nobody yet"
                        onChange={setTplAcc} />
                    </div>
                  </div>

                  <p className="note">
                    <strong>{plan.subtaskCount}</strong> subtask
                    {plan.subtaskCount === 1 ? '' : 's'} will be created:
                  </p>
                  <ol className="tpl__preview">
                    {plan.subtasks.map((s, i) => (
                      <li key={i}>
                        {s.title}
                        {s.estHours ? <span className="muted"> · {s.estHours}h</span> : null}
                        {s.priority ? <span className="muted"> · {s.priority}</span> : null}
                      </li>
                    ))}
                  </ol>
                </>
              )}

              <div className="editcard__foot">
                <span className="editcard__status">
                  {tplBusy
                    ? 'Creating…'
                    : plan
                      ? 'Creates ' + (plan.subtaskCount + 1) + ' tickets in total.'
                      : 'Pick a template to see what it would create.'}
                </span>
                <button type="button" className="btn btn--ghost"
                  onClick={() => { setApplying(false); setTplError(''); setPlan(null); setTplId('') }}
                  disabled={tplBusy}>
                  Cancel
                </button>
                <button type="button" className="btn" onClick={runApply}
                  disabled={tplBusy || !plan}>
                  {plan ? 'Create ' + (plan.subtaskCount + 1) + ' tickets' : 'Create tickets'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <div className="callout callout--plain">
          <p className="callout__title">
            {tickets.length === 0 ? 'No tickets on this list yet' : 'Nothing in this tab'}
          </p>
          <p>
            {tickets.length === 0
              ? 'Use New ticket to add the first one.'
              : search || activeFilters
                ? 'No tickets match the current search or filters.'
                : `Nothing is ${TICKET_TABS.find(t => t.key === tab)?.label.toLowerCase()} right now.`}
          </p>
        </div>
      ) : (
        <div className="tablewrap">
          <table className="fields tickets">
            <thead>
              <tr>
                {mayEdit && (
                  <th scope="col" className="tickets__pick">
                    <input
                      type="checkbox"
                      checked={allPicked}
                      ref={el => { if (el) el.indeterminate = pickedRows.length > 0 && !allPicked }}
                      disabled={bulkRunning}
                      aria-label={allPicked ? 'Clear the selection' : 'Select every ticket shown'}
                      title="Select every ticket shown. Shift-click a row's box to select a range."
                      onChange={() => {
                        if (allPicked) clearPicks()
                        else setPicks(order.map(t => t.entryId), true)
                      }}
                    />
                  </th>
                )}
                <th scope="col" className="tickets__num">#</th>
                <th scope="col">Title</th>
                {spansLists && !byList && <th scope="col">{listNoun}</th>}
                {byList && <th scope="col">Status</th>}
                <th scope="col">Priority</th>
                <th scope="col">Accountable</th>
                <th scope="col">Responsible</th>
                <th scope="col">Time</th>
                <th scope="col">Due</th>
                <th scope="col"><span className="visually-hidden">Move</span></th>
              </tr>
            </thead>
            <tbody>
              {groups.map(g => (
                <Fragment key={g.key}>
                  {(g.status || g.list) && (
                    <tr className="grouprow">
                      {/* #, Title, (List | Status), Priority, Accountable, Responsible,
                          Time, Due, Move. The third column only exists on the all-lists
                          board - List in status mode, Status in list mode - and a group
                          row that spans the wrong count leaves a visible notch in the
                          table. */}
                      <td colSpan={(spansLists ? 9 : 8) + (mayEdit ? 1 : 0)}>
                        {mayEdit && (() => {
                          const ids = g.rows.map(t => t.entryId)
                          const n = ids.filter(id => picked.has(id)).length
                          return (
                            <input
                              type="checkbox"
                              className="grouprow__pick"
                              checked={n === ids.length}
                              ref={el => { if (el) el.indeterminate = n > 0 && n < ids.length }}
                              disabled={bulkRunning}
                              aria-label="Select this group"
                              onChange={() => setPicks(ids, n !== ids.length)}
                            />
                          )
                        })()}
                        {g.list ? (
                          g.list.clientId
                            ? <Link className="grouprow__list" to={`/clients/${g.list.clientId}/tickets`}>{g.list.name}</Link>
                            : <span className="grouprow__list">{g.list.name}</span>
                        ) : (
                          <span className="pill" data-status={g.status.replace(/\s+/g, '')}>{g.status}</span>
                        )}
                        <span className="grouprow__n">{g.rows.length}</span>
                      </td>
                    </tr>
                  )}
                  {g.rows.map(t => {
                    const kids = childrenOf[t.entryId] || []
                    const open = !!expanded[t.entryId]
                    return (
                      <Fragment key={t.entryId}>
                        {renderRow(t, false, kids, open)}
                        {open && kids.map(k => renderRow(k, true, [], false))}
                      </Fragment>
                    )
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </section>
  )
}
