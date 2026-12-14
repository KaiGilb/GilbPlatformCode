// Made-up viewer entry for the plugin tests: imports nothing.
export const viewer: string = "powerpoint";
export function start(text: string): string {
  return viewer + ":" + text;
}
