// Cloudflare Pages Functions middleware — runs before every request, static assets included.
// Thin entry that delegates to the preview lock in functions/_lib/preview-lock.ts.
import { previewLock } from './_lib/preview-lock'

export const onRequest: PagesFunction<{ PREVIEW_PASSWORD?: string }> = (ctx) =>
  previewLock(ctx.request, ctx.env, () => ctx.next())
