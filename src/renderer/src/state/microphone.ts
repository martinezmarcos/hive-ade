import { VOICE_RATE } from '@shared/contract'

const REASONS: Record<string, string> = {
  NotAllowedError: 'Hive cannot use the microphone. Allow it in the privacy settings of the system.',
  NotFoundError: 'No microphone was found.',
  NotReadableError: 'The microphone could not be opened. Another app may be using it.'
}

/** Runs in the audio thread, which only takes code from a URL. It hands over what it hears, some 30 times a second. */
const TAP = `registerProcessor('tap', class extends AudioWorkletProcessor {
  kept = new Float32Array(512)
  size = 0
  process([[channel]]) {
    if (!channel) return true
    this.kept.set(channel, this.size)
    this.size += channel.length
    if (this.size === this.kept.length) {
      this.port.postMessage(this.kept)
      this.size = 0
    }
    return true
  }
})`

/**
 * Gives samples as `voice.hear` wants them, until the function it returns lets go of the microphone.
 * `onEnd` is for a microphone that goes away meanwhile.
 */
export async function record(onAudio: (samples: Float32Array) => void, onEnd: () => void): Promise<() => void> {
  // Hive plays nothing back, and taking an echo away costs words.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false } }).catch((error: unknown) => {
    throw new Error(REASONS[(error as DOMException).name] ?? 'The microphone could not be opened.')
  })
  // A context of this rate also converts to it.
  const context = new AudioContext({ sampleRate: VOICE_RATE })
  const release = () => {
    stream.getTracks().forEach((track) => track.stop())
    if (context.state !== 'closed') void context.close()
  }
  const url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }))
  try {
    await context.audioWorklet.addModule(url)
    const tap = new AudioWorkletNode(context, 'tap')
    tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => onAudio(data)
    // It gives out silence. Without a way to the speakers, nothing would run it.
    context.createMediaStreamSource(stream).connect(tap).connect(context.destination)
    await context.resume()
    // It does not come from `stop()`, only from outside.
    stream.getTracks().forEach((track) => track.addEventListener('ended', onEnd))
    return release
  } catch (error) {
    release()
    throw error
  } finally {
    URL.revokeObjectURL(url)
  }
}
