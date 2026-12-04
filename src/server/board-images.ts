/**
 * Storing a picture for a room's board.
 *
 * The browser has already scaled the picture down and re-encoded it as PNG or
 * JPEG (src/board/imageUpload.ts), so what arrives here is a data URL. It is
 * still checked: only those two types, under the size limit, and with bytes
 * that really start like the type they claim to be.
 *
 * Every picture in a room is filed under that room's tutor. A student has no
 * account to file anything under, and the tutor is who the room belongs to.
 */

import { appFiles } from 'deepspace/worker'
import type { Env } from '../../worker.js'

const BOARD_IMAGE_RE = /^data:image\/(png|jpeg);base64,/
const MAX_BOARD_IMAGE_CHARS = 3_000_000

const NOT_A_PICTURE = 'That file is not a picture the board can show.'

/** Whether the bytes really are the kind of image they were sent as. */
function looksLike(kind: 'png' | 'jpeg', bytes: Uint8Array): boolean {
  const starts = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte)
  return kind === 'png' ? starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) : starts(0xff, 0xd8, 0xff)
}

export type BoardImageResult =
  | { ok: true; src: string }
  | { ok: false; error: string; status: 400 | 429 | 500 }

/**
 * Check a picture and store it for `roomId`.
 *
 * `spend` counts the picture against whoever's daily allowance applies and
 * returns a refusal when that allowance is used up. It is called only once the
 * picture has passed its checks, so a rejected file costs nothing.
 */
export async function storeBoardImage(
  env: Env,
  room: { roomId: string; ownerId: string },
  image: unknown,
  spend: () => Promise<string | null>,
): Promise<BoardImageResult> {
  const dataUrl = typeof image === 'string' ? image : ''
  const header = BOARD_IMAGE_RE.exec(dataUrl)
  if (!header) return { ok: false, error: NOT_A_PICTURE, status: 400 }
  if (dataUrl.length > MAX_BOARD_IMAGE_CHARS) {
    return { ok: false, error: 'That picture is too large. Try a smaller one.', status: 400 }
  }
  const kind = header[1] as 'png' | 'jpeg'

  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = Uint8Array.from(atob(dataUrl.slice(header[0].length)), (ch) => ch.charCodeAt(0))
  } catch {
    return { ok: false, error: NOT_A_PICTURE, status: 400 }
  }
  if (!looksLike(kind, bytes)) return { ok: false, error: NOT_A_PICTURE, status: 400 }

  const overLimit = await spend()
  if (overLimit) return { ok: false, error: overLimit, status: 429 }

  const extension = kind === 'png' ? 'png' : 'jpg'
  try {
    const file = await appFiles(env, { scope: 'app', userId: room.ownerId }).upload(
      new Blob([bytes], { type: `image/${kind}` }),
      { key: `boards/${room.roomId}/${crypto.randomUUID()}.${extension}`, name: `picture.${extension}` },
    )
    return { ok: true, src: file.path }
  } catch (error) {
    console.error(`[board image] upload failed room=${room.roomId}: ${String(error)}`)
    return { ok: false, error: 'The picture could not be saved. Try again.', status: 500 }
  }
}
