export type RGB = [number, number, number]

export function rgbFromHex(hex: string): RGB {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
}

export function mixRgb(top: RGB, bottom: RGB, alpha: number): RGB {
  return [
    top[0] * alpha + bottom[0] * (1 - alpha),
    top[1] * alpha + bottom[1] * (1 - alpha),
    top[2] * alpha + bottom[2] * (1 - alpha)
  ]
}

export function luminance(rgb: RGB) {
  const linear = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return .2126 * linear(rgb[0]) + .7152 * linear(rgb[1]) + .0722 * linear(rgb[2])
}

export function contrastRatio(a: RGB, b: RGB) {
  const first = luminance(a), second = luminance(b)
  return (Math.max(first, second) + .05) / (Math.min(first, second) + .05)
}

/** Hue in degrees, when the color is sufficiently chromatic. */
export function rgbHue(rgb: RGB): number | undefined {
  const [r, g, b] = rgb
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const chroma = max - min
  if (chroma < 8) return undefined
  const sector = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma
  return (sector * 60 + 360) % 360
}
