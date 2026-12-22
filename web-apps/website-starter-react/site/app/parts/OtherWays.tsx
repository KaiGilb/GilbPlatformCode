// A second way to reach the owner, for a visitor the form cannot serve. From site.config.ts.
import { contact } from '../../site.config'

export function OtherWays({ email = contact.email, phone = contact.phone }: { email?: string; phone?: string }) {
  if (!email && !phone) return null
  return (
    <p className="prose-p">
      You can also reach us
      {email ? <> by email at <a className="prose-a" href={`mailto:${email}`}>{email}</a></> : null}
      {email && phone ? ' or' : ''}
      {phone ? <> by phone at <a className="prose-a" href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a></> : null}.
    </p>
  )
}
