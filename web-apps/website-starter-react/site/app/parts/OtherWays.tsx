// A second way to reach the owner, for a visitor the form cannot serve. From site.config.ts.
import { contact } from '../../site.config'
import { useWords } from '../words'

export function OtherWays({ email = contact.email, phone = contact.phone }: { email?: string; phone?: string }) {
  const { otherWays } = useWords()
  if (!email && !phone) return null
  return (
    <p className="prose-p">
      {otherWays.lead}
      {email ? <> {otherWays.email} <a className="prose-a" href={`mailto:${email}`}>{email}</a></> : null}
      {email && phone ? ` ${otherWays.or}` : ''}
      {phone ? <> {otherWays.phone} <a className="prose-a" href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a></> : null}.
    </p>
  )
}
