import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, getDeals, type Deal } from '../api'
import DealEditor from '../components/DealEditor'
import { useRecord } from './CompanyRecord'

/*
 * One deal, on a page of its own: /clients/<company>/deals/<entry>.
 *
 * A deal used to open only as an editor inside whichever board you clicked it on, so
 * it had no address: it could not be bookmarked, opened in a new tab, or pasted into a
 * chat. It lives under the company record so the company header and tabs stay above it.
 *
 * Read through `getDeals` for the company rather than `getDeal`, because that call also
 * returns the loss reasons and lead sources the editor's dropdowns need.
 */

type State =
  | { phase: 'loading' }
  | { phase: 'ready'; deal: Deal | null; lossReasons: string[]; sources: string[] }
  | { phase: 'error'; error: ApiError }

export default function CompanyDeal() {
  const { company } = useRecord()
  const { entryId = '' } = useParams()
  const navigate = useNavigate()
  const id = company.id
  const listHref = `/clients/${id}/deals`

  const [state, setState] = useState<State>({ phase: 'loading' })

  const load = useCallback(() => {
    getDeals({ companyId: id })
      .then(data => setState({
        phase: 'ready',
        deal: data.rows.find(d => d.entryId === entryId) || null,
        lossReasons: data.lossReasons || [],
        sources: data.sources || [],
      }))
      .catch(err => setState({
        phase: 'error',
        error: err instanceof ApiError ? err : new ApiError(String(err)),
      }))
  }, [id, entryId])

  useEffect(() => { setState({ phase: 'loading' }); load() }, [load])

  // Close goes back where you came from (the pipeline, the follow-ups, Home); a page
  // opened straight from a link has nowhere to go back to, so it lands on the deals tab.
  const leave = useCallback(() => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1)
    else navigate(listHref)
  }, [navigate, listHref])

  return (
    <>
      <p className="muted">
        <Link className="inlink" to={listHref}>← All deals for {company.name}</Link>
      </p>

      {state.phase === 'loading' && <p className="empty">Loading the deal…</p>}

      {state.phase === 'error' && (
        <div className="callout">
          <p className="callout__title">
            {state.error.needsLogin ? 'Sign in required' : 'Could not load this deal'}
          </p>
          <p>{state.error.message}</p>
          <p className="callout__actions">
            <button type="button" className="btn" onClick={load}>Try again</button>
          </p>
        </div>
      )}

      {state.phase === 'ready' && !state.deal && (
        <div className="callout callout--plain">
          <p className="callout__title">No such deal</p>
          <p>It may have been deleted, or the link belongs to another company.</p>
          <p className="callout__actions">
            <Link className="btn" to={listHref}>See this company’s deals</Link>
          </p>
        </div>
      )}

      {state.phase === 'ready' && state.deal && (
        <DealEditor
          companyId={id}
          companyName={company.name}
          deal={state.deal}
          lossReasons={state.lossReasons}
          sources={state.sources}
          onSaved={load}
          onDeleted={() => navigate(listHref, { replace: true })}
          onClose={leave}
        />
      )}
    </>
  )
}
