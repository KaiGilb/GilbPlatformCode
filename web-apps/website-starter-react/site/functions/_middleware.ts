// Cloudflare Pages middleware: the password lock for a site that is not public yet.
// It runs for pages only in a build made with PREVIEW_LOCK_BUILD=1 (dist/_routes.json); in a normal
// build only /api/* runs a function, and that passes through without the PREVIEW_PASSWORD setting.
// A locked build without a long enough password shows nothing of the site.
import { previewLock } from './_lib/preview-lock'

export const onRequest = (context: {
  request: Request
  env: { PREVIEW_PASSWORD?: string }
  next: () => Promise<Response>
}): Promise<Response> => previewLock(context.request, context.env, () => context.next())
