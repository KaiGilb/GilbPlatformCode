// Cloudflare Pages Function for /api/contact. The work is in workers/form-handler.ts.
import { type FormHandlerEnv, handleContact } from '../../workers/form-handler'

export const onRequestPost = async (context: { request: Request; env: FormHandlerEnv }): Promise<Response> =>
  handleContact(context.request, context.env)
