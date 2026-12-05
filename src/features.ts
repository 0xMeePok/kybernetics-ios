/**
 * Feature flags, read from Vite env vars at build time (as on the website).
 *
 * VITE_FACTORY_APP: "true" turns on the factory app's flash layout (ASH-33). Off, as on the site.
 */
export const FACTORY_APP_ENABLED = import.meta.env.VITE_FACTORY_APP === 'true'

/**
 * The website keeps Wi-Fi behind VITE_WIFI and sends over USB by default. The app has no USB at
 * all: everything goes over Wi-Fi, so this is always true here. The screen still needs a player
 * built with Wi-Fi on (ESPER_WIFI in the firmware), which the website's own builds leave off.
 */
export function wifiEnabled(): boolean {
  return true
}
