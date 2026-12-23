// Runs only while the site is built (and in dev). Writes one finished page.
import { Readable } from 'node:stream'
import { prerenderToNodeStream } from 'react-dom/static'
import { type EntryContext, ServerRouter } from 'react-router'

export default async function handleRequest(
  request: Request,
  status: number,
  headers: Headers,
  context: EntryContext,
) {
  let failed = false
  const { prelude } = await prerenderToNodeStream(<ServerRouter context={context} url={request.url} />, {
    onError(error) {
      failed = true
      const path = new URL(request.url).pathname
      console.error(`Page ${path} cannot be built: ${error instanceof Error ? error.message : String(error)}`)
    },
  })
  headers.set('Content-Type', 'text/html')
  return new Response(Readable.toWeb(prelude as unknown as Readable) as ReadableStream, { status: failed ? 500 : status, headers })
}
