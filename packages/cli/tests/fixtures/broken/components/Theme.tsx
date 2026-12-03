// Browser-only code at the top level of a component module
export const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;

export function Theme() {
  return <div className={dark ? 'dark' : 'light'} />;
}
