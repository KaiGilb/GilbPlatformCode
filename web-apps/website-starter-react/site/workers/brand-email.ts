// The contact mail, drawn with the colors and fonts of design-tokens.json.
import tokens from '../design-tokens.json'

const b = tokens.brand
const c = b.color

export interface ContactEmailData {
  name?: string
  email?: string
  message?: string
  company?: string
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
/** For every value a visitor typed. */
export const escapeHtml = (value = ''): string => value.replace(/[&<>"']/g, (ch) => entities[ch]!)

export function renderContactEmail(d: ContactEmailData): string {
  const safe = escapeHtml
  return `<!doctype html>
<html>
  <body style="margin:0;background:${c.bg};font-family:${b.font.sans};color:${c.fg};line-height:${b.type.lineHeight};">
    <div style="max-width:560px;margin:0 auto;padding:24px;">
      <div style="background:${c.primary};color:${c.primaryFg};padding:16px 20px;border-radius:${b.radius.md};font-weight:600;">
        ${safe(b.identity.siteName)}: new contact message
      </div>
      <table style="width:100%;margin-top:20px;border-collapse:collapse;">
        <tr><td style="padding:6px 0;color:${c.muted};width:90px;">Name</td><td style="padding:6px 0;">${safe(d.name)}</td></tr>
        <tr><td style="padding:6px 0;color:${c.muted};">Email</td><td style="padding:6px 0;">${safe(d.email)}</td></tr>
        ${d.company ? `<tr><td style="padding:6px 0;color:${c.muted};">Company</td><td style="padding:6px 0;">${safe(d.company)}</td></tr>` : ''}
      </table>
      <div style="margin-top:16px;padding:16px;border:1px solid ${c.muted}33;border-radius:${b.radius.md};white-space:pre-wrap;">${safe(d.message)}</div>
      <p style="margin-top:24px;color:${c.muted};font-size:13px;">Sent from ${safe(b.identity.siteName)}.</p>
    </div>
  </body>
</html>`
}
