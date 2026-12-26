/** The version of this app that runs now (Control Center, Software Updates). 'original' is the page that comes with Acadamix. */
export const VERSION = document.querySelector<HTMLMetaElement>('meta[name="radx-version"]')?.content || 'original'
