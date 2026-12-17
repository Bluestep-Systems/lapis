import { Link, NavLink, Navigate, Route, Routes } from 'react-router-dom'
import type { ReactElement } from 'react'
import Clients from './routes/Clients'
import ClientTickets from './routes/ClientTickets'
import CompanyRecord from './routes/CompanyRecord'
import CompanyInfo from './routes/CompanyInfo'
import CompanyContacts from './routes/CompanyContacts'
import CompanyFiles from './routes/CompanyFiles'
import Tickets from './routes/Tickets'
import Explorer from './routes/Explorer'
import UnderConstruction from './routes/UnderConstruction'
import Resources from './routes/Resources'
import ArtifactPage from './routes/ArtifactPage'
import Videos from './routes/Videos'
import VideoNew from './routes/VideoNew'
import VideoPage from './routes/VideoPage'
import NoAccess from './routes/NoAccess'
import Welcome from './routes/Welcome'
import LoginGate from './routes/LoginGate'
import RefusalGate from './routes/RefusalGate'
import CrmDashboard from './routes/CrmDashboard'
import Home from './routes/Home'
import CrmPipeline from './routes/CrmPipeline'
import CrmClosed from './routes/CrmClosed'
import CrmFollowUps from './routes/CrmFollowUps'
import CompanyDeals from './routes/CompanyDeals'
import CompanyDeal from './routes/CompanyDeal'
import CrmProspecting from './routes/CrmProspecting'
import CsQueue from './routes/CsQueue'
import CsSurveys from './routes/CsSurveys'
import CsQuarter from './routes/CsQuarter'
import CompanySuccess from './routes/CompanySuccess'
import Sprints from './routes/Sprints'
import MySprint from './routes/MySprint'
import Settings from './routes/Settings'
import Reports from './routes/Reports'
import TimeReport from './routes/TimeReport'
import BillableReport from './routes/BillableReport'
import AgreementsReport from './routes/AgreementsReport'
import FinanceReport from './routes/FinanceReport'
import Scorecard from './routes/Scorecard'
import SurveyReport from './routes/SurveyReport'
import TicketPage from './routes/TicketPage'
import Intake from './routes/Intake'
import CompanyAgreements from './routes/CompanyAgreements'
import AgreementTemplates from './routes/AgreementTemplates'
import DesignerPage from './routes/DesignerPage'
import EnvelopeSignPage from './routes/EnvelopeSignPage'
import { SECTIONS } from './sections'
import { logoutUrl, type Capability } from './api'
import { SessionProvider, useSession } from './session'
import ToolsMenu from './components/ToolsMenu'
import OutlookReturn from './components/OutlookReturn'
import StaffRecord from './routes/StaffRecord'
import EvaluationLog from './routes/EvaluationLog'
import SelfAssessment from './routes/SelfAssessment'
import UserMenu from './components/UserMenu'

/*
 * A route nobody without the capability may open.
 *
 * Both halves matter. Hiding the nav item alone leaves the URL working, and a bookmarked
 * or pasted link is exactly how someone arrives at a page they should not see, so the
 * route is checked too, not just the menu.
 *
 * This is presentation. The endpoint runs as the caller against the platform's form ACLs,
 * so a hand-made request gets nothing back regardless of what this renders. What the
 * check buys is that the app never shows a screen it cannot fill.
 */
function Guarded({
  needs,
  what,
  children,
}: {
  needs: Capability
  what: string
  children: ReactElement
}) {
  // No loading branch: Shell does not render any route until the session has landed, so
  // `can` is always answering from a real session by the time this runs.
  const { can } = useSession()
  if (!can(needs)) return <NoAccess what={what} needs={CAPABILITY_LABELS[needs]} />
  return children
}

/**
 * How a capability is described to the person who lacks it.
 *
 * Role names, not capability names: "Leadership" is something a person can go and ask
 * for, whereas "editSprints" is an internal identifier that tells them nothing. The
 * server is the authority on the mapping; this is only the wording.
 */
const CAPABILITY_LABELS: Record<Capability, string> = {
  viewClients: 'any role',
  editClients: 'Leadership, Sales or Client Success',
  viewDeals: 'Leadership, Accounting or Sales',
  editDeals: 'Leadership or Sales',
  viewMoney: 'Sales or Accounting',
  viewContacts: 'any role',
  editContacts: 'Leadership, Sales or Client Success',
  viewFiles: 'any role',
  editFiles: 'any role except Accounting',
  viewOwner: 'any role',
  editOwner: 'Leadership, Sales or Client Success',
  viewTickets: 'Leadership, Relate Engineer, Infra Engineer or Client Success',
  editTickets: 'Leadership, Relate Engineer, Infra Engineer or Client Success',
  viewSprints: 'Leadership, Relate Engineer, Infra Engineer or Client Success',
  editSprints: 'Leadership',
  viewStaff: 'any role',
  editStaff: 'Leadership',
  viewSettings: 'Leadership',
  grantRoles: 'Leadership',
  viewReports: 'Leadership or Accounting',
  viewScorecard: 'Leadership',
  viewSchema: 'Leadership, Relate Engineer or Infra Engineer',
  deleteCompanies: 'Leadership',
  viewResources: 'any role',
  editResources: 'any role',
  viewCs: 'Leadership, Accounting or Client Success',
  editCs: 'Leadership or Client Success',
  viewSurveys: 'Leadership or Client Success',
  adminCs: 'Leadership',
  viewAgreements: 'Leadership, Accounting or Sales',
  editAgreements: 'Leadership or Sales',
  manageAgreementTemplates: 'Leadership or Sales',
  manageClientAccess: 'Leadership or Client Success',
}

const CANONICAL_HOST = 'lapis.bluestep.net'
// Lapis has no separate invite-landing site yet (Cobalt's is cobalt-beh.bluestep.net). Set its host here once one exists.
const STALE_INVITE_HOST = ''

function Shell() {
  const { loading, error, signedOut, refusal, can, roles, reload, setRefusal } = useSession()

  /*
   * Three whole-screen states, ahead of the frame rather than inside it.
   *
   * The gate has to replace the app, not sit in its content area: "gated behind login"
   * means a signed-out visitor sees no nav, no brand chrome to click, and no shell that
   * implies there is something behind it. Checking `loading` first is what stops an
   * authenticated user seeing the sign-in form flash before their session arrives.
   */
  /*
   * cobalt-beh.bluestep.net is the "Cobalt - Behavioral" site, the only Cobalt site in the
   * Behavioral unit, so it is where invite sign-ups land. It does not get the GitHub
   * deploys (cobalt.bluestep.net is a separate site), so it only ever shows the waiting
   * page: anyone who already holds roles is sent on to the real Cobalt.
   */
  if (!loading && !signedOut && roles.length > 0 && window.location.hostname === STALE_INVITE_HOST) {
    window.location.replace('https://' + CANONICAL_HOST + '/')
    return null
  }

  if (loading) {
    return (
      <div className="boot">
        <span className="brand__mark" aria-hidden="true" />
        <p>Signing you in…</p>
      </div>
    )
  }

  // Signed in but refused by the platform's access gate (a password to change, an e-mail
  // to confirm, a locked org): its own screen, ahead of the sign-in form it would
  // otherwise be mistaken for.
  if (refusal) return <RefusalGate refusal={refusal} />

  if (signedOut) return <LoginGate onAuthenticated={reload} onRefused={setRefusal} />

  if (error) {
    return (
      <div className="boot boot--bad">
        <h1>Cobalt could not read your session</h1>
        <p>{error}</p>
        {/* Signing out is the one useful action here: a half-valid session is the most
            likely cause, and starting over clears it. */}
        <p><a className="btn" href={logoutUrl()}>Sign out and start again</a></p>
      </div>
    )
  }

  // A section is in the nav only if its capability is held. `needs` lives on the section
  // itself, so the nav and the route below read the same declaration.
  const sections = SECTIONS.filter(s => !s.needs || can(s.needs))

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="brand__mark" aria-hidden="true" />
          <span className="brand__name">Cobalt</span>
          <span className="brand__sub">ERP</span>
        </Link>

        {/* Driven by SECTIONS, so a nav item and its page can never disagree. */}
        <nav className="mainnav" aria-label="Sections">
          {sections.map(s => (
            <NavLink key={s.key} to={s.path} end={s.path === '/'}>{s.label}</NavLink>
          ))}
        </nav>

        <div className="topbar__end">
          {can('viewSchema') && <ToolsMenu />}
          {/* Identity, display mode and the way out, all behind one control: the same
              shape as the eccrm CRM's account menu. The standalone theme button that used
              to sit here moved inside it; the sign-in screen still has one, because you
              cannot open an account menu before you have an account. */}
          <UserMenu />
        </div>
      </header>

      {/* The tail of the Outlook round trip, shown wherever the callback drops you. */}
      <OutlookReturn />

      <main>
        {/*
          Signed in but holding no roles is not an error and not a login problem. It is a
          real, correct state with its own answer, and the only one left to handle here now
          that the gate and the boot states are above.
        */}
        {roles.length === 0 ? (
          // Mostly a newly invited person waiting for Finish setup (cobalt-user-invites).
          <Welcome />
        ) : (
          <Routes>
            {/* Only the unbuilt sections get a placeholder. A built one keeps its nav
                item and takes its own routes below. */}
            {SECTIONS.filter(s => !s.built).map(s => (
              <Route
                key={s.key}
                path={s.path}
                element={
                  s.needs ? (
                    <Guarded needs={s.needs} what={s.label}>
                      <UnderConstruction section={s} />
                    </Guarded>
                  ) : (
                    <UnderConstruction section={s} />
                  )
                }
              />
            ))}

            {/*
                Home takes the root. Not guarded by a capability: it shows only what is
                already yours, so there is nothing on it a signed-in person should not
                see, and gating the landing page on anything would drop somebody on a
                "not for you" screen the moment they sign in.
            */}
            <Route path="/" element={<Home />} />
            {/* The sign-up page's Continue lands here; anyone with roles goes on to Home. */}
            <Route path="/welcome" element={<Navigate to="/" replace />} />

            <Route path="/crm" element={<Guarded needs="viewDeals" what="CRM"><CrmDashboard /></Guarded>} />
            <Route path="/crm/pipeline" element={<Guarded needs="viewDeals" what="The pipeline"><CrmPipeline /></Guarded>} />
            <Route path="/crm/prospecting" element={<Guarded needs="viewDeals" what="Prospecting"><CrmProspecting /></Guarded>} />
            <Route path="/crm/follow-ups" element={<Guarded needs="viewDeals" what="Follow-ups"><CrmFollowUps /></Guarded>} />
            <Route path="/crm/closed" element={<Guarded needs="viewDeals" what="Won and lost deals"><CrmClosed /></Guarded>} />
            {/*
                Client Success. Every page needs `viewCs` except Surveys, which needs the
                narrower `viewSurveys`: Accounting can see that an account is unhappy
                without reading the words the client typed, and that boundary is the
                endpoint's, enforced again here so the app never offers a screen it
                cannot fill.
            */}
            <Route path="/cs" element={<Guarded needs="viewCs" what="Client Success"><CsQueue /></Guarded>} />
            <Route path="/cs/surveys" element={<Guarded needs="viewSurveys" what="Survey responses"><CsSurveys /></Guarded>} />
            <Route path="/cs/quarter" element={<Guarded needs="viewCs" what="The quarter review"><CsQuarter /></Guarded>} />

            <Route path="/sprints" element={<Guarded needs="viewSprints" what="Sprints"><Sprints /></Guarded>} />
            {/* Your own sprint work, as a kanban. viewTickets rather than viewSprints:
                this is your queue arranged by status, not the team's capacity plan, and
                the two have different audiences. */}
            <Route path="/sprints/mine/:sprint"
              element={<Guarded needs="viewTickets" what="Your sprint work"><MySprint /></Guarded>} />
            {/* Reports. The index is a directory of cards; each report is its own route
                under it, guarded on the same capability the section is - Leadership and
                Accounting. A report that needed a narrower gate would declare it in
                `reports.ts` and carry it here, the way Surveys does under CS. */}
            <Route path="/reports" element={<Guarded needs="viewReports" what="Reports"><Reports /></Guarded>} />
            <Route path="/reports/time"
              element={<Guarded needs="viewReports" what="The time report"><TimeReport /></Guarded>} />
            <Route path="/reports/billable"
              element={<Guarded needs="viewReports" what="The billable time report"><BillableReport /></Guarded>} />
            <Route path="/reports/agreements"
              element={<Guarded needs="viewAgreements" what="The agreements report"><AgreementsReport /></Guarded>} />
            <Route path="/reports/finance"
              element={<Guarded needs="viewReports" what="The finance report"><FinanceReport /></Guarded>} />
            {/* Leadership alone: the one report with a narrower gate than its section. */}
            <Route path="/reports/scorecard"
              element={<Guarded needs="viewScorecard" what="The scorecard"><Scorecard /></Guarded>} />
            {/* Leadership and Client Success. Client Success cannot open the Reports
                directory, so this one is also linked from the Client Success pages. */}
            <Route path="/reports/surveys"
              element={<Guarded needs="viewSurveys" what="The client surveys report"><SurveyReport /></Guarded>} />

            <Route path="/settings" element={<Guarded needs="viewSettings" what="Settings"><Settings /></Guarded>} />
            {/* A person gets a page of their own, the same as a company. Same gate as the
                directory it opens from; the write paths keep their own stricter ones. */}
            {/* Same gate as Settings, not the weaker viewStaff it used to carry: a staff
                record IS the Settings data for one person, and it is only reachable from
                there. Gating the tab while leaving /staff/<id> open would move the door
                rather than close it. */}
            <Route path="/staff/:id" element={<Guarded needs="viewSettings" what="Staff records"><StaffRecord /></Guarded>} />
            {/* Quarterly evaluations. No capability gate on either: a supervisor of record who
                is not Leadership reviews their own reports, and the person opens their own
                self-assessment link. The Maestro decides, and 404s everyone else. */}
            <Route path="/staff/:id/evaluations/:entryId" element={<EvaluationLog />} />
            <Route path="/self-assessment/:staffId/:entryId" element={<SelfAssessment />} />

            {/* Clients is live. It sits under /clients rather than the root now that
                Home has it, and is reached from Home and from CRM.

                A company record is a LAYOUT: its name, facts, stage control and tab strip
                are rendered once, and each section below is a child route, so the header
                stays put whichever tab you are on, tickets included. */}
            <Route path="/clients" element={<Guarded needs="viewClients" what="Clients"><Clients /></Guarded>} />
            <Route
              path="/clients/:id"
              element={<Guarded needs="viewClients" what="This client"><CompanyRecord /></Guarded>}
            >
              <Route index element={<CompanyInfo />} />
              {/*
                Deals on every company, lead and client alike: a client's deals are
                upsells. Tickets stay routed for every CATEGORY even though the TAB is
                hidden for a lead: a link from elsewhere should still resolve rather than
                fall through to the catch-all, and the board says plainly when there is
                nothing on it.

                Both are guarded on their own capability, like `success` below. The
                parent route only asks for `viewClients`, and since 2026-08-26 neither of
                these is a read every role holds: deals are Sales/Accounting/Leadership,
                tickets are engineering/CS/Leadership. Without the guard a rep following
                an old ticket link gets the screen and then a raw API failure, instead of
                the panel that explains who the page is for.
              */}
              <Route
                path="deals"
                element={<Guarded needs="viewDeals" what="This company’s deals"><CompanyDeals /></Guarded>}
              />
              {/* One deal on its own page, so it has a link you can bookmark or share. */}
              <Route
                path="deals/:entryId"
                element={<Guarded needs="viewDeals" what="This deal"><CompanyDeal /></Guarded>}
              />
              <Route
                path="tickets"
                element={<Guarded needs="viewTickets" what="This client’s tickets"><ClientTickets /></Guarded>}
              />
              <Route path="contacts" element={<CompanyContacts />} />
              {/* The client's CS history. Routed for every company even though the TAB is
                  hidden for a lead, so a link from the queue always resolves, and a
                  Former Client keeps the record of how it went. Guarded in its own right:
                  the parent route only asks for `viewClients`, and account health is a
                  narrower read than a company's name. */}
              <Route
                path="success"
                element={<Guarded needs="viewCs" what="This client’s success record"><CompanySuccess /></Guarded>}
              />
              <Route path="files" element={<CompanyFiles />} />
              {/* Agreements: e-signature envelopes on this company. Routed for
                  every company (a lead is exactly who gets sent a contract). */}
              <Route path="agreements" element={<CompanyAgreements />} />
            </Route>

            {/* The field-placement designer and the in-app signing page live
                OUTSIDE the record layout: both own the full viewport and neither
                wants the record header re-rendering above a pdf.js canvas. */}
            <Route
              path="/clients/:id/agreements/:entryId/design"
              element={<Guarded needs="editAgreements" what="The field designer"><DesignerPage mode="env" /></Guarded>}
            />
            <Route
              path="/clients/:id/agreements/:entryId/sign/:rid"
              element={<Guarded needs="viewAgreements" what="In-app signing"><EnvelopeSignPage /></Guarded>}
            />
            <Route
              path="/agreements/templates"
              element={<Guarded needs="viewAgreements" what="Agreement templates"><AgreementTemplates /></Guarded>}
            />
            <Route
              path="/agreements/templates/:entryId/design"
              element={<Guarded needs="manageAgreementTemplates" what="The template designer"><DesignerPage mode="tpl" /></Guarded>}
            />

            {/* A ticket is a page of its own, addressed by its org-wide number, so the
                link can be pasted into a chat and opened by whoever gets it. An entry id
                works in the same slot for a ticket that never got a number. */}
            <Route
              path="/tickets/:key"
              element={<Guarded needs="viewTickets" what="This ticket"><TicketPage /></Guarded>}
            />

            {/* Wesley guided intake. Addressed by the client it is for, so the entry
                point on a client's board is a plain link and the page can be sent to
                someone who needs to raise a request.

                Deliberately ungated beyond being signed in: raising a request is the one
                thing anyone with a login should be able to do, and it creates a ticket
                rather than reading anyone else's. */}
            <Route path="/clients/:clientId/request" element={<Intake />} />
            <Route path="/request" element={<Intake />} />

            {/* The schema explorer is a tool, not a section: reached from the
                Tools menu. Its deep links live under /schema so they stay
                bookmarkable. */}
            <Route path="/tickets" element={<Guarded needs="viewTickets" what="Tickets"><Tickets /></Guarded>} />

            {/* Resources: the artifact library. Everyone can see it — the section's
                value is that nobody has to wonder whether they're allowed to look. */}
            <Route path="/resources" element={<Guarded needs="viewResources" what="Resources"><Resources /></Guarded>} />
            <Route path="/resources/videos" element={<Guarded needs="viewResources" what="Videos"><Videos /></Guarded>} />
            <Route path="/resources/videos/new" element={<Guarded needs="viewResources" what="New video"><VideoNew /></Guarded>} />
            <Route path="/resources/videos/:id" element={<Guarded needs="viewResources" what="This video"><VideoPage /></Guarded>} />
            <Route path="/resources/:id" element={<Guarded needs="viewResources" what="This artifact"><ArtifactPage /></Guarded>} />
            <Route path="/schema" element={<Guarded needs="viewSchema" what="The schema explorer"><Explorer /></Guarded>} />
            <Route
              path="/schema/type/:typeId"
              element={<Guarded needs="viewSchema" what="The schema explorer"><Explorer /></Guarded>}
            />
            <Route
              path="/schema/form/:formId"
              element={<Guarded needs="viewSchema" what="The schema explorer"><Explorer /></Guarded>}
            />

            <Route path="*" element={<UnderConstruction section={SECTIONS[0]} />} />
          </Routes>
        )}
      </main>
    </div>
  )
}

export default function App() {
  /*
   * The provider wraps the shell rather than sitting in main.tsx, so the header can gate
   * its own nav from the same session the routes use: one fetch for the whole app.
   */
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  )
}
