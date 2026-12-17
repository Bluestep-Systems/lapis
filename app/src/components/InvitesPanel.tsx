import { useCallback, useEffect, useState } from 'react'
import {
  ApiError, getStaffInvites, sendStaffInvite, resendStaffInvite, cancelStaffInvite,
  discardStaffInvite, finishStaffSetup, DEPARTMENTS, EMPLOYMENT_TYPES, STAFF_ROLES,
  type StaffInvite, type StaffInviteList, type StaffInviteStatus,
} from '../api'

/*
 * Settings → Users → Invites. Leadership only (`grantRoles`).
 *
 * Inviting emails a BlueStep sign-up link that works for 14 days. The person picks their
 * own username and password; Cobalt keeps what Leadership picked (roles, title,
 * department) on the invite. Once they sign up the row turns "Needs setup", and Finish
 * setup makes them staff with those roles. Nothing is granted before that click.
 *
 * Cancel is not revoke: Cobalt cannot kill a platform link, so a cancelled link still
 * makes a login, just one with no access. The page says so where it matters.
 */

const STATUS_LABEL: Record<StaffInviteStatus, string> = {
  NEEDS_SETUP: 'Needs setup',
  PENDING: 'Pending',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
  SET_UP: 'Set up',
}

type Draft = {
  firstName: string; lastName: string; email: string
  jobTitle: string; department: string; employmentType: string; roles: string[]
}

const EMPTY: Draft = {
  firstName: '', lastName: '', email: '', jobTitle: '', department: '',
  employmentType: 'Full-time', roles: [],
}

function when(iso: string): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '-' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function InvitesPanel({ onPeopleChanged }: { onPeopleChanged: () => void }) {
  const [list, setList] = useState<StaffInviteList | null>(null)
  const [loadError, setLoadError] = useState('')
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const [showDone, setShowDone] = useState(false)

  const load = useCallback(() => {
    getStaffInvites()
      .then(data => { setList(data); setLoadError('') })
      .catch(err => setLoadError(err instanceof ApiError ? err.message : String(err)))
  }, [])

  useEffect(() => { load() }, [load])

  const roleOptions = list?.staffRoles?.length ? list.staffRoles : [...STAFF_ROLES]

  /** Runs one action; the server's own words are what the user sees, success or not. */
  function run(key: string, work: Promise<unknown>, said: (result: any) => string, peopleChanged = false) {
    if (busy) return
    setBusy(key); setFailure(''); setNotice('')
    work
      .then(result => {
        setNotice(said(result))
        load()
        if (peopleChanged) onPeopleChanged()
      })
      .catch(err => setFailure(err instanceof ApiError ? err.message : String(err)))
      .finally(() => setBusy(''))
  }

  function send() {
    const first = draft.firstName.trim()
    const last = draft.lastName.trim()
    const email = draft.email.trim()
    if (!first || !last) { setFailure('First and last name are both needed.'); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setFailure('Enter a valid work email.'); return }
    run('send', sendStaffInvite({
      firstName: first, lastName: last, email,
      jobTitle: draft.jobTitle.trim(), department: draft.department,
      employmentType: draft.employmentType, roles: draft.roles,
    }), (inv: StaffInvite) => {
      setOpen(false); setDraft(EMPTY)
      const extra = inv.warnings?.length ? ' ' + inv.warnings.join(' ') : ''
      return `Invite sent to ${inv.email}. It expires ${when(inv.expiresAt)}.${extra}`
    })
  }

  function toggleRole(role: string) {
    setDraft(x => ({
      ...x,
      roles: x.roles.indexOf(role) < 0 ? [...x.roles, role] : x.roles.filter(r => r !== role),
    }))
  }

  const rows = (list?.rows || []).filter(r => showDone || r.status !== 'SET_UP')
  const doneCount = (list?.rows || []).filter(r => r.status === 'SET_UP').length

  return (
    <section className="panel invites" aria-labelledby="invites-h">
      <div className="panel__head">
        <h2 id="invites-h">Invites</h2>
        <span className="panel__note">
          They pick their own username and password. You finish their setup once they sign up.
        </span>
        <button type="button" className="btn btn--sm" disabled={!!busy}
          onClick={() => { setOpen(o => !o); setFailure(''); setNotice('') }}>
          <span aria-hidden="true">+</span> Invite person
        </button>
      </div>

      {notice && <p className="board2__notice" role="status">{notice}</p>}
      {failure && <p className="editcard__err" role="alert">{failure}</p>}

      {open && (
        <div className="editcard">
          <div className="editcard__head">
            <h2>Invite someone to Cobalt</h2>
            <p className="note">
              We email them a link to create their BlueStep login. It works for 14 days. Nothing
              below takes effect until you press Finish setup after they sign up.
            </p>
          </div>
          <div className="efgrid">
            <div className="ef">
              <label htmlFor="i-first">First name<span className="ef__req" aria-hidden="true">*</span></label>
              <input id="i-first" type="text" value={draft.firstName} autoFocus autoComplete="off"
                onChange={e => setDraft(x => ({ ...x, firstName: e.target.value }))} />
            </div>
            <div className="ef">
              <label htmlFor="i-last">Last name<span className="ef__req" aria-hidden="true">*</span></label>
              <input id="i-last" type="text" value={draft.lastName} autoComplete="off"
                onChange={e => setDraft(x => ({ ...x, lastName: e.target.value }))} />
            </div>
            <div className="ef">
              <label htmlFor="i-email">Work email<span className="ef__req" aria-hidden="true">*</span></label>
              <input id="i-email" type="email" value={draft.email} autoComplete="off"
                onChange={e => setDraft(x => ({ ...x, email: e.target.value }))} />
            </div>
            <div className="ef">
              <label htmlFor="i-title">Job title</label>
              <input id="i-title" type="text" value={draft.jobTitle} autoComplete="off"
                onChange={e => setDraft(x => ({ ...x, jobTitle: e.target.value }))} />
            </div>
            <div className="ef">
              <label htmlFor="i-dept">Department</label>
              <select id="i-dept" value={draft.department}
                onChange={e => setDraft(x => ({ ...x, department: e.target.value }))}>
                <option value="">-</option>
                {DEPARTMENTS.map(x => <option key={x} value={x}>{x}</option>)}
              </select>
            </div>
            <div className="ef">
              <label htmlFor="i-type">Employment type</label>
              <select id="i-type" value={draft.employmentType}
                onChange={e => setDraft(x => ({ ...x, employmentType: e.target.value }))}>
                <option value="">-</option>
                {EMPLOYMENT_TYPES.map(x => <option key={x} value={x}>{x}</option>)}
              </select>
            </div>
            <fieldset className="ef ef--wide rolebox">
              <legend className="rolebox__legend">Roles</legend>
              <p className="rolebox__hint">
                What they will be able to see once set up. You can change these any time.
              </p>
              <div className="rolebox__grid">
                {roleOptions.map(role => (
                  <label className="checkline" key={role}>
                    <input type="checkbox" checked={draft.roles.indexOf(role) >= 0}
                      onChange={() => toggleRole(role)} />
                    <span>{role}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="editcard__foot">
            <span className="editcard__status">{busy === 'send' ? 'Sending…' : ''}</span>
            <button type="button" className="btn btn--ghost" disabled={!!busy}
              onClick={() => { setOpen(false); setDraft(EMPTY) }}>Cancel</button>
            <button type="button" className="btn" disabled={!!busy} onClick={send}>Send invite</button>
          </div>
        </div>
      )}

      {loadError && <p className="editcard__err" role="alert">Could not load invites: {loadError}</p>}

      {list && rows.length === 0 && (
        <p className="empty">No open invites.</p>
      )}

      {rows.length > 0 && (
        <div className="tablewrap">
          <table className="fields">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Status</th>
                <th scope="col">Roles</th>
                <th scope="col">Sent</th>
                <th scope="col">Expires</th>
                <th scope="col">Invited by</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const key = r.email
                const canResend = r.status === 'PENDING' || r.status === 'EXPIRED'
                const canCancel = r.status === 'PENDING' || r.status === 'EXPIRED' || r.status === 'NEEDS_SETUP'
                const canDiscard = r.status === 'CANCELLED' || r.status === 'EXPIRED'
                return (
                  <tr key={key} data-off={r.status === 'CANCELLED' || r.status === 'SET_UP' ? '' : undefined}>
                    <th scope="row">
                      {`${r.firstName} ${r.lastName}`.trim() || <span className="muted">(no name)</span>}
                      <span className="contacts__title">{r.email}</span>
                    </th>
                    <td className="nowrap">
                      <span className={'mark' + (r.status === 'NEEDS_SETUP' ? ' mark--primary' : '')}>
                        {STATUS_LABEL[r.status]}{r.status === 'CANCELLED' && r.signedUp ? ' (signed up)' : ''}
                      </span>
                      {r.resentCount > 0 && <span className="muted"> · resent {r.resentCount}×</span>}
                    </td>
                    <td>
                      {r.roles.length
                        ? <span className="rolechips">{r.roles.map(x => <span className="rolechip" key={x}>{x}</span>)}</span>
                        : <span className="muted">none</span>}
                    </td>
                    <td className="nowrap">{when(r.sentAt)}</td>
                    <td className="nowrap">{r.status === 'SET_UP' ? '-' : when(r.expiresAt)}</td>
                    <td>{r.invitedByName || <span className="muted">-</span>}</td>
                    <td className="leads__act">
                      {r.status === 'NEEDS_SETUP' && (
                        <button type="button" className="btn btn--sm" disabled={!!busy}
                          onClick={() => run('setup:' + key, finishStaffSetup(r.email), res => res.note, true)}>
                          {busy === 'setup:' + key ? 'Setting up…' : 'Finish setup'}
                        </button>
                      )}
                      {canResend && (
                        <button type="button" className="linkbtn" disabled={!!busy}
                          onClick={() => run('resend:' + key, resendStaffInvite(r.email),
                            (inv: StaffInvite) => `New link sent to ${inv.email}. The old one no longer works. Expires ${when(inv.expiresAt)}.`)}>
                          Resend
                        </button>
                      )}
                      {canCancel && (
                        <button type="button" className="linkbtn" disabled={!!busy}
                          title="The emailed link keeps working until it expires, but whoever uses it gets no access."
                          onClick={() => run('cancel:' + key, cancelStaffInvite(r.email), res => res.note)}>
                          Cancel
                        </button>
                      )}
                      {canDiscard && (
                        <button type="button" className="linkbtn" disabled={!!busy}
                          onClick={() => run('discard:' + key, discardStaffInvite(r.email), () => `Invite for ${r.email} removed.`)}>
                          Discard
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {doneCount > 0 && (
        <p className="panel__foot">
          <label className="checkline">
            <input type="checkbox" checked={showDone} onChange={e => setShowDone(e.target.checked)} />
            <span>Show {doneCount} finished invite{doneCount === 1 ? '' : 's'}</span>
          </label>
        </p>
      )}
      <p className="panel__foot">
        Cancel stops setup, not the link: a cancelled link still creates a login, with no access.
      </p>
    </section>
  )
}
