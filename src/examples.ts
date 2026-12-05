type ExampleDetails = {
  id: string
  title: string
  description: string
  thumbnail: string
}

/** Laid out to the screen's exact pixels: the clock drawn by the screen, the callout as a picture. */
export type Example = ExampleDetails & {
  kind: 'clock' | 'callout'
}

export const ON_THE_SCREEN = 'On the screen'
export const SELECTED = 'Selected'

/**
 * The website also has a digital clock here. The app leaves it out: the screen only learns the time
 * over USB (or from a board linked to it, also over USB), so sent over Wi-Fi it would wait for the
 * time for ever. Its drawing code stays, to keep this folder close to the website's.
 */
export const examples: Example[] = [
  {
    id: 'callout',
    title: 'Callout',
    description: 'A name and a short description, typed below.',
    thumbnail: '/examples/callout-thumb.svg',
    kind: 'callout',
  },
]

export function exampleById(id: string): Example | undefined {
  return examples.find((example) => example.id === id)
}

export function nextExampleIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null
  if (key === 'ArrowDown' || key === 'ArrowRight') return (current + 1) % count
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (current - 1 + count) % count
  return null
}
