// Imported FIRST by every Office viewer (word.ts, and excel and powerpoint next): the library makes an inline-worker Blob when it is loaded,
// so the resolver has to be on the window before the library's code runs. See resolver.ts.
import { createResolver, type ResolverScope } from "./resolver";

export const resolver = createResolver(globalThis as unknown as ResolverScope);
