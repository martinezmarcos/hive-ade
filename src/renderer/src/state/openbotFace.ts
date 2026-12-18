import { OPENBOT_EXPRESSIONS, OPENBOT_SHAPES, type OpenBotAvatar } from '@shared/contract'

export const FACE_CELL = 80

export function faceCells(avatar: Pick<OpenBotAvatar, 'shape' | 'expression'>) {
  const shape = OPENBOT_SHAPES.indexOf(avatar.shape)
  const expression = OPENBOT_EXPRESSIONS.indexOf(avatar.expression)
  return {
    body: { x: shape * FACE_CELL, y: 0 },
    eyes: { x: expression * FACE_CELL, y: shape * FACE_CELL }
  }
}

const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
const FELT = 0.55

/** The bloub felt color ramp (MIT). */
export function tintRamp(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16)
  const colour = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => toLinear(v / 255))
  const ramp = new Uint8ClampedArray(768)
  for (let grey = 0; grey < 256; grey++) {
    const light = (toLinear(grey / 255) / toLinear(FELT)) ** 0.6
    const sheen = 0.08 * Math.max(0, (grey / 255 - FELT) / (1 - FELT)) ** 2
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, colour[c]! * light)
      const out = Math.round(toSrgb(v + (1 - v) * sheen) * 255)
      ramp[grey * 3 + c] = Math.round(255 * (out / 255) ** 1.18)
    }
  }
  return ramp
}

export function tintBody(pixels: Uint8ClampedArray, ramp: Uint8ClampedArray) {
  for (let i = 0; i < pixels.length; i += 4) {
    const grey = pixels[i]! * 3
    pixels[i] = ramp[grey]!
    pixels[i + 1] = ramp[grey + 1]!
    pixels[i + 2] = ramp[grey + 2]!
    const alpha = pixels[i + 3]!
    if (alpha < 22) pixels[i + 3] = Math.max(0, 2 * alpha - 22)
  }
}
