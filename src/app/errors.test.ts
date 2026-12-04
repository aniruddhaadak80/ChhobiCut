import { describe, expect, it } from 'vitest'
import { friendlyErrorKey, isLikelyVideo } from './errors'

describe('friendlyErrorKey', () => {
  it('maps network failures from the model download', () => {
    expect(friendlyErrorKey(new TypeError('Failed to fetch'))).toBe('error.network')
    expect(friendlyErrorKey(new Error('Could not locate file: "https://huggingface.co/x/onnx/encoder.onnx"'))).toBe('error.network')
  })
  it('maps out-of-memory errors', () => {
    expect(friendlyErrorKey(new RangeError('Array buffer allocation failed'))).toBe('error.memory')
    expect(friendlyErrorKey(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }))).toBe('error.memory')
    expect(friendlyErrorKey(new Error('RuntimeError: memory access out of bounds'))).toBe('error.memory')
  })
  it('maps unreadable video and missing audio', () => {
    expect(friendlyErrorKey(new Error('This file could not be read as video. Try MP4 (H.264) or WebM.'))).toBe('error.codec')
    expect(friendlyErrorKey(new Error('EncodingError: Unable to decode audio data'))).toBe('error.codec')
    expect(friendlyErrorKey(new Error('This video has no audio track to transcribe'))).toBe('error.noAudio')
  })
  it('leaves unknown errors alone', () => {
    expect(friendlyErrorKey(new Error('weird'))).toBeNull()
  })
})

describe('isLikelyVideo', () => {
  it('accepts video MIME types and known extensions, rejects others', () => {
    expect(isLikelyVideo({ name: 'a.bin', type: 'video/mp4' })).toBe(true)
    expect(isLikelyVideo({ name: 'clip.MOV', type: '' })).toBe(true)
    expect(isLikelyVideo({ name: 'notes.txt', type: 'text/plain' })).toBe(false)
    expect(isLikelyVideo({ name: 'song.mp3', type: 'audio/mpeg' })).toBe(false)
  })
})
