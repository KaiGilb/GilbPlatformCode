// Your own sections: every component exported from a file in app/sections/.
export const sections: Record<string, unknown> = {}
for (const module of Object.values(import.meta.glob<Record<string, unknown>>('../sections/*.tsx', { eager: true }))) {
  for (const [name, value] of Object.entries(module)) {
    if (!/^[A-Z]/.test(name) || typeof value !== 'function') continue
    if (sections[name] && sections[name] !== value) throw new Error(`Two sections in app/sections/ are both called ${name}.`)
    sections[name] = value
  }
}
