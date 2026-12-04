/**
 * Media elements in this app only ever load object URLs minted from a Blob or File the user
 * picked (or one we built). These helpers keep it that way: no raw strings reach `src`.
 */

/** `blob:<origin>/<uuid>`: never another scheme, never HTML metacharacters or whitespace. */
export function isObjectUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('blob:') && !/[<>"'`\s\\]/.test(url)
}

/** URL.createObjectURL, but only for a real Blob/File. */
export function createObjectUrl(media: Blob): string {
  if (!(media instanceof Blob)) throw new TypeError('Expected a Blob or File')
  return URL.createObjectURL(media)
}

/** Point a <video>/<audio> at an object URL, refusing anything that is not one. */
export function setMediaSource(el: HTMLMediaElement, url: string): void {
  if (typeof url !== 'string' || !url.startsWith('blob:') || /[<>"'`\s\\]/.test(url)) {
    throw new TypeError('Refusing to load a media source that is not an object URL')
  }
  // A valid object URL (`blob:<ascii origin>/<uuid>`) is unchanged by encodeURI; serialising it
  // anyway means no character of it can ever be read as markup by the media element.
  el.src = encodeURI(url)
}
