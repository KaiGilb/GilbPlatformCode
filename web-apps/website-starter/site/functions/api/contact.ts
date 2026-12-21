// Cloudflare Pages Function — file-based route /api/contact (same origin as the static site).
// Thin entry that delegates to the shared handler in workers/form-handler.ts.
import { handleContact, type FormHandlerEnv } from '../../workers/form-handler'

export const onRequestPost: PagesFunction<FormHandlerEnv> = async (context) => {
  return handleContact(context.request, context.env)
}
