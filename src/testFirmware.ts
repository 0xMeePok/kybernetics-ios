import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * For tests only. The player's C sources live in the website's repo (firmware/), not here. Tests
 * that check the app against them (the formats, the clock, the partition tables) compile them
 * from KYBERNETICS_FIRMWARE, for example
 *   KYBERNETICS_FIRMWARE=../esper-magician/firmware npm test
 * and are skipped without it, as they are without a C compiler.
 */
export const FIRMWARE = resolve(process.env.KYBERNETICS_FIRMWARE ?? join(process.cwd(), 'firmware'))

export const HAS_FIRMWARE = existsSync(join(FIRMWARE, 'main'))

export const CAN_BUILD_FIRMWARE = HAS_FIRMWARE && spawnSync('cc', ['--version']).status === 0
