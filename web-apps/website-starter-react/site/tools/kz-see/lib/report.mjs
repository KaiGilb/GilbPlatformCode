export function buildMarkdown(r) {
  const L = []
  L.push('# kz-see report', '')
  L.push(`Target: ${r.target}${r.server ? ` (served at 127.0.0.1:${r.server.port})` : ''}`)
  const way = r.browser.mode === 'one-process' ? `one process (${r.browser.why})` : 'the normal way'
  L.push(r.browser.mode ? `Browser: ${r.browser.channel} ${r.browser.version}, ${way}` : 'Browser: none started')
  const total = r.combos.length + r.axe.length + (r.options.lighthouse ? r.options.routes.length * 2 : 0)
  if (r.missing.length) {
    L.push(`INCOMPLETE: ${r.missing.length} of ${total} checks are missing. Do not call the site checked.`)
    for (const m of r.missing) L.push(`- ${m}`)
    if (r.missing.some((m) => m.includes('not run: the time limit'))) L.push('Check fewer pages at a time, or give more time with --limit <seconds>.')
  } else L.push(`All ${total} checks were run.`)
  L.push('')
  if (r.routeFolders?.length > 1) {
    L.push('Routes: ' + r.routeFolders.map((x) => `${x.route} -> ${x.slug}/`).join(', '), '')
  }
  L.push('| route | size | scheme | HTTP | overflow px | console err | page err | failed req | note | broken images |')
  L.push('|---|---|---|---|---|---|---|---|---|---|')
  for (const c of r.combos) {
    if (c.error && c.status === undefined) {
      L.push(`| ${c.route} | ${c.width}x${c.height} | ${c.scheme} | - | - | - | - | - | ERROR: ${c.error} | - |`); continue
    }
    const notes = []
    if (c.error) notes.push('ERROR: ' + c.error)
    if (c.overflowElements?.length) notes.push('overflow: ' + c.overflowElements.map((e) => `${e.selector}@${e.right}`).join(', '))
    if (c.fullScaleNote) notes.push(c.fullScaleNote)
    L.push(`| ${c.route} | ${c.width}x${c.height} | ${c.scheme} | ${c.status} | ${c.overflowPx} | ${c.consoleErrors?.length ?? 0} | ${c.pageErrors?.length ?? 0} | ${c.failedRequests?.length ?? 0} | ${notes.join('; ')} | ${c.brokenImages ?? '-'} |`)
  }
  const acted = r.combos.filter((c) => c.actions?.length)
  if (acted.length) {
    L.push('', '## Actions (applied after load, before capture)', '')
    const seen = new Set()
    for (const c of acted) for (const a of c.actions) {
      const desc = a.type === 'click' ? `click ${a.selector}` : a.type === 'scroll' ? `scroll ${a.px}px` : `type ${a.selector} = ${JSON.stringify(a.text)}`
      const line = `- ${c.route}: ${desc} -> ${a.ok ? 'ok' : 'FAILED: ' + a.error}`
      if (!seen.has(line)) { seen.add(line); L.push(line) }
    }
  }
  const details = r.combos.filter((c) => c.consoleErrors?.length || c.pageErrors?.length || c.failedRequests?.length)
  if (details.length) {
    L.push('', '## Console and network problems', '')
    for (const c of details) {
      const tag = `${c.route} ${c.width}x${c.height} ${c.scheme}`
      for (const e of c.consoleErrors) L.push(`- ${tag}: console error: ${e.text}`)
      for (const e of c.pageErrors) L.push(`- ${tag}: page error: ${e}`)
      for (const e of c.failedRequests) L.push(`- ${tag}: ${e.status ?? e.reason} ${e.url}`)
    }
  }
  if (r.options.axe) {
    L.push('', '## Axe', '')
    for (const a of r.axe) {
      if (a.error) { L.push(`- ${a.route} ${a.scheme}: ERROR ${a.error}`); continue }
      L.push(`### ${a.route}: ${a.scheme} @ ${a.width}px: ${a.violations.length} violation(s)`)
      for (const v of a.violations) L.push(`- **${v.id}** (${v.impact}) ${v.help}: ${v.nodes} node(s): ${v.targets.join(' | ')}`)
    }
  }
  if (r.lighthouse) {
    L.push('', '## Lighthouse', '')
    const lh = r.lighthouse
    if (lh.error) L.push(`ERROR: ${lh.error}`)
    else {
      L.push(`Lighthouse ${lh.lighthouseVersion || '?'} driven by ${lh.browser?.channel || '?'} (${lh.browser?.path || '?'})`, '')
      const cats = [...new Set(lh.runs.flatMap((x) => Object.keys(x.scores || {})))]
      L.push(`| route | preset | ${cats.join(' | ')} | note |`, `|---|---|${cats.map(() => '---').join('|')}|---|`)
      for (const x of lh.runs) L.push(`| ${x.route} | ${x.preset} | ${cats.map((c) => x.scores?.[c] ?? '-').join(' | ')} | ${x.error ? 'ERROR: ' + x.error : ''} |`)
      if (lh.fallbackErrors?.length) L.push('', 'Fallbacks: ' + lh.fallbackErrors.join(' | '))
    }
  }
  L.push('', '## Images', '')
  for (const c of r.combos) {
    if (c.full) L.push(`- ${c.full}`)
    if (c.fold) L.push(`- ${c.fold}`)
  }
  return L.join('\n')
}
