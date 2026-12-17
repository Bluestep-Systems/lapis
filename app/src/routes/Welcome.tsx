import { logoutUrl } from '../api'
import { useSession } from '../session'

/*
 * What a signed-in person with no roles sees, wherever they land.
 *
 * Mostly someone who just accepted an invite: the sign-up page's Continue button lands on
 * /welcome (the "Cobalt - Behavioral" site's home URL is ../welcome). Their access is set
 * by Leadership pressing Finish setup, so there is nothing for them to do but wait.
 * Brandon's wording (2026-12-10): an admin will fill in their permissions; check back later.
 */
export default function Welcome() {
  const { session } = useSession()
  const first = (session?.fullName || '').split(/[\s,]+/).filter(w => w && w.toLowerCase() !== 'null')[0]

  return (
    <section className="page">
      <header className="page__head">
        <p className="eyebrow">Cobalt</p>
        <h1>{first ? `You're all set, ${first}` : "You're all set"}</h1>
        <p className="page__sub-text">
          Your account is ready. An admin will set up your permissions. Check back later.
        </p>
      </header>
      <div className="noaccess">
        <p className="noaccess__fix">
          Once someone in Leadership finishes your setup, sign in at{' '}
          <a className="inlink" href="https://cobalt.bluestep.net/">cobalt.bluestep.net</a>{' '}
          with the username and password you just made. If it has been a while, ask them to
          finish it on Settings → Users.
        </p>
        <p className="noaccess__go">
          <a className="uc__link" href={logoutUrl()}>Sign out</a>
        </p>
      </div>
    </section>
  )
}
