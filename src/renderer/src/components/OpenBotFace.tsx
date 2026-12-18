import { useEffect, useState } from 'react'
import type { OpenBotAvatar } from '@shared/contract'
import bodiesUrl from '../assets/openbot-bodies.webp'
import eyesUrl from '../assets/openbot-eyes.webp'
import { FACE_CELL, faceCells, tintBody, tintRamp } from '../state/openbotFace'

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

let sheets: Promise<[HTMLImageElement, HTMLImageElement]> | undefined
const faces = new Map<string, Promise<string>>()
const faceKey = (avatar: OpenBotAvatar) => [avatar.shape, avatar.expression, avatar.color.toLowerCase()].join('/')

async function paintFace(avatar: OpenBotAvatar) {
  const [bodies, eyes] = await (sheets ??= Promise.all([loadImage(bodiesUrl), loadImage(eyesUrl)]))
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = FACE_CELL
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  const cells = faceCells(avatar)
  context.drawImage(bodies, cells.body.x, cells.body.y, FACE_CELL, FACE_CELL, 0, 0, FACE_CELL, FACE_CELL)
  const body = context.getImageData(0, 0, FACE_CELL, FACE_CELL)
  tintBody(body.data, tintRamp(avatar.color))
  context.putImageData(body, 0, 0)
  context.drawImage(eyes, cells.eyes.x, cells.eyes.y, FACE_CELL, FACE_CELL, 0, 0, FACE_CELL, FACE_CELL)
  return canvas.toDataURL()
}

function cachedFace(avatar: OpenBotAvatar) {
  const key = faceKey(avatar)
  let result = faces.get(key)
  if (!result) {
    result = paintFace(avatar)
    faces.set(key, result)
  }
  return result
}

export function OpenBotFace({ avatar, size = 24 }: { avatar?: OpenBotAvatar; size?: number }) {
  const [loaded, setLoaded] = useState<{ key: string; url: string }>()
  const shape = avatar?.shape
  const expression = avatar?.expression
  const color = avatar?.color
  const key = avatar && faceKey(avatar)
  useEffect(() => {
    if (!shape || !expression || !color) return
    const current = { shape, expression, color }
    let active = true
    void cachedFace(current).then(url => {
      if (active) setLoaded({ key: faceKey(current), url })
    }, () => {})
    return () => { active = false }
  }, [shape, expression, color])
  return <span className="openbot-face" aria-hidden="true" style={{ width: size, height: size }}>
    {loaded && loaded.key === key && <img src={loaded.url} width={size} height={size} alt="" draggable={false}/>}
  </span>
}
