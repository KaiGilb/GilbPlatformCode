// Non-Tailwind brand binding (proves the JSON-source-of-truth model from
// 4Sol.S.Mech.BrandConfig.TailwindPresetJSONTokens): server/worker code reads design-tokens.json
// directly — NOT via Tailwind — to render brand-consistent transactional email.
// The SAME file that drives the Tailwind preset drives this HTML. Swap the brand → email rebrands.
import tokens from '../design-tokens.json'

const b = tokens.brand
const c = b.color

export interface ContactEmailData {
  name?: string
  email?: string
  message?: string
}

/** Brand-aligned HTML email built from design tokens (colors, font, radius). */
export function renderContactEmail(d: ContactEmailData): string {
  const safe = (s = '') => s.replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<!doctype html>
<html>
  <body style="margin:0;background:${c.bg};font-family:${b.font.sans};color:${c.fg};line-height:${b.type.lineHeight};">
    <div style="max-width:560px;margin:0 auto;padding:24px;">
      <div style="background:${c.primary};color:${c.primaryFg};padding:16px 20px;border-radius:${b.radius.md};font-weight:600;">
        ${safe(b.identity.siteName)} — new contact message
      </div>
      <table style="width:100%;margin-top:20px;border-collapse:collapse;">
        <tr><td style="padding:6px 0;color:${c.muted};width:90px;">Name</td><td style="padding:6px 0;">${safe(d.name)}</td></tr>
        <tr><td style="padding:6px 0;color:${c.muted};">Email</td><td style="padding:6px 0;">${safe(d.email)}</td></tr>
      </table>
      <div style="margin-top:16px;padding:16px;border:1px solid ${c.muted}33;border-radius:${b.radius.md};white-space:pre-wrap;">${safe(d.message)}</div>
      <p style="margin-top:24px;color:${c.muted};font-size:13px;">Sent from ${safe(b.identity.siteName)}.</p>
    </div>
  </body>
</html>`
}
