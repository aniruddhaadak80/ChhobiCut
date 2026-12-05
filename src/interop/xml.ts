/**
 * A small, safe XML reader for the NLE interchange formats (FCPXML, Premiere xmeml).
 *
 * It is deliberately not a general XML parser. It never fetches anything and never defines
 * entities, so it is immune to XXE and to entity-expansion ("billion laughs") attacks by
 * construction:
 * - a DOCTYPE is accepted only as a bare name (`<!DOCTYPE fcpxml>`); an internal subset,
 *   `SYSTEM` / `PUBLIC` external ids and any `<!ENTITY …>` are refused outright;
 * - only the five predefined entities and numeric character references are decoded;
 * - input size, element count, nesting depth, attribute count and name length are capped;
 * - the walk is iterative (no recursion), so deep nesting cannot overflow the stack;
 * - attributes live in a `Map`, so hostile names such as `__proto__` cannot reach prototypes.
 *
 * Pure and DOM-free: the web app, the CLI and the MCP server share it.
 */
import { InputLimitError, LIMITS, assertTextSize } from '../security/limits'

export class XmlError extends Error {
  override name = 'XmlError'
}

export interface XmlElement {
  name: string
  attrs: Map<string, string>
  children: XmlElement[]
  /** Concatenated character data directly inside this element (trimmed by readers as needed). */
  text: string
}

const PREDEFINED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function isNameChar(c: number): boolean {
  return (
    (c >= 97 && c <= 122) || // a-z
    (c >= 65 && c <= 90) || // A-Z
    (c >= 48 && c <= 57) || // 0-9
    c === 95 || // _
    c === 45 || // -
    c === 46 || // .
    c === 58 || // :
    c > 127
  )
}

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13
}

/** Decode the predefined entities and numeric references; anything else is refused. */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  let out = ''
  let i = 0
  while (i < s.length) {
    const amp = s.indexOf('&', i)
    if (amp < 0) {
      out += s.slice(i)
      break
    }
    out += s.slice(i, amp)
    const semi = s.indexOf(';', amp + 1)
    if (semi < 0 || semi - amp > 12) throw new XmlError('Malformed entity reference')
    const ref = s.slice(amp + 1, semi)
    if (ref.startsWith('#')) {
      const hex = ref[1] === 'x' || ref[1] === 'X'
      const digits = ref.slice(hex ? 2 : 1)
      if (!digits || !(hex ? /^[0-9a-fA-F]{1,6}$/ : /^[0-9]{1,7}$/).test(digits)) throw new XmlError('Malformed character reference')
      const cp = parseInt(digits, hex ? 16 : 10)
      const valid = cp === 9 || cp === 10 || cp === 13 || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff)
      if (!valid) throw new XmlError('Character reference to a character XML does not allow')
      out += String.fromCodePoint(cp)
    } else {
      const v = Object.prototype.hasOwnProperty.call(PREDEFINED, ref) ? PREDEFINED[ref] : undefined
      if (v === undefined) throw new XmlError(`Entity "&${ref.slice(0, 20)};" is not allowed (only the XML built-ins)`)
      out += v
    }
    i = semi + 1
  }
  return out
}

/** Parse `text` into an element tree. Throws `XmlError` / `InputLimitError` on anything unsafe or malformed. */
export function parseXml(text: string, maxChars: number = LIMITS.timelineChars): XmlElement {
  assertTextSize(text, maxChars, 'XML file')
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const n = s.length
  let i = 0
  let root: XmlElement | null = null
  const stack: XmlElement[] = []
  let nodes = 0
  let sawDoctype = false

  const expect = (cond: boolean, msg: string) => {
    if (!cond) throw new XmlError(msg)
  }
  const readName = (): string => {
    const start = i
    while (i < n && isNameChar(s.charCodeAt(i))) i++
    const name = s.slice(start, i)
    expect(name.length > 0, 'Expected a name')
    if (name.length > LIMITS.xmlNameChars) throw new InputLimitError('XML name is too long')
    return name
  }
  const skipSpace = () => {
    while (i < n && isSpace(s.charCodeAt(i))) i++
  }

  while (i < n) {
    const lt = s.indexOf('<', i)
    const chunk = lt < 0 ? s.slice(i) : s.slice(i, lt)
    if (chunk) {
      if (stack.length) {
        const top = stack[stack.length - 1]
        if (top.text.length + chunk.length > LIMITS.xmlTextChars) throw new InputLimitError('XML text node is too long')
        top.text += decodeEntities(chunk)
      } else expect(chunk.trim() === '', 'Text outside the root element')
    }
    if (lt < 0) break
    i = lt
    if (s.startsWith('<?', i)) {
      const end = s.indexOf('?>', i + 2)
      expect(end >= 0, 'Unterminated processing instruction')
      i = end + 2
      continue
    }
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4)
      expect(end >= 0, 'Unterminated comment')
      i = end + 3
      continue
    }
    if (s.startsWith('<![CDATA[', i)) {
      expect(stack.length > 0, 'CDATA outside the root element')
      const end = s.indexOf(']]>', i + 9)
      expect(end >= 0, 'Unterminated CDATA section')
      const top = stack[stack.length - 1]
      if (top.text.length + (end - i) > LIMITS.xmlTextChars) throw new InputLimitError('XML text node is too long')
      top.text += s.slice(i + 9, end)
      i = end + 3
      continue
    }
    if (s.startsWith('<!', i)) {
      // Only `<!DOCTYPE name>` before the root. No internal subset, no external id, no ENTITY.
      expect(!sawDoctype && root === null && stack.length === 0, 'Unexpected markup declaration')
      expect(s.startsWith('<!DOCTYPE', i), 'Markup declarations (ENTITY, ELEMENT, …) are not allowed')
      const end = s.indexOf('>', i)
      expect(end >= 0, 'Unterminated DOCTYPE')
      const body = s.slice(i + 9, end)
      if (body.includes('[') || /\b(?:SYSTEM|PUBLIC)\b/.test(body) || body.includes('ENTITY'))
        throw new XmlError('DOCTYPE with an internal subset or external id is refused (XXE / entity expansion)')
      expect(/^\s+[A-Za-z_][\w.:-]{0,63}\s*$/.test(body), 'Malformed DOCTYPE')
      sawDoctype = true
      i = end + 1
      continue
    }
    if (s.startsWith('</', i)) {
      i += 2
      const name = readName()
      skipSpace()
      expect(s[i] === '>', 'Malformed end tag')
      i++
      const top = stack.pop()
      expect(!!top && top.name === name, `Mismatched end tag </${name.slice(0, 40)}>`)
      continue
    }
    // Start tag.
    i++
    expect(root === null || stack.length > 0, 'More than one root element')
    const el: XmlElement = { name: readName(), attrs: new Map(), children: [], text: '' }
    if (++nodes > LIMITS.xmlNodes) throw new InputLimitError('XML file has too many elements')
    if (stack.length >= LIMITS.xmlDepth) throw new InputLimitError('XML is nested too deeply')
    let selfClosing = false
    for (;;) {
      const before = i
      skipSpace()
      if (s.startsWith('/>', i)) {
        selfClosing = true
        i += 2
        break
      }
      if (s[i] === '>') {
        i++
        break
      }
      expect(i < n, 'Unterminated start tag')
      expect(i > before, 'Expected whitespace between attributes')
      const key = readName()
      skipSpace()
      expect(s[i] === '=', 'Expected = after attribute name')
      i++
      skipSpace()
      const q = s[i]
      expect(q === '"' || q === "'", 'Attribute value must be quoted')
      const end = s.indexOf(q, i + 1)
      expect(end >= 0, 'Unterminated attribute value')
      const raw = s.slice(i + 1, end)
      expect(!raw.includes('<'), 'Attribute value contains <')
      if (raw.length > LIMITS.xmlTextChars) throw new InputLimitError('XML attribute is too long')
      expect(!el.attrs.has(key), 'Duplicate attribute')
      if (el.attrs.size >= LIMITS.xmlAttrs) throw new InputLimitError('Too many XML attributes on one element')
      el.attrs.set(key, decodeEntities(raw))
      i = end + 1
    }
    if (stack.length) stack[stack.length - 1].children.push(el)
    else root = el
    if (!selfClosing) stack.push(el)
  }
  expect(stack.length === 0, 'Unclosed element')
  expect(root !== null, 'No root element')
  return root as XmlElement
}

/** First direct child named `name`. */
export function child(el: XmlElement | undefined, name: string): XmlElement | undefined {
  return el?.children.find((c) => c.name === name)
}

/** All direct children named `name`. */
export function children(el: XmlElement | undefined, name: string): XmlElement[] {
  return el ? el.children.filter((c) => c.name === name) : []
}

/** Trimmed text of the first direct child named `name`. */
export function childText(el: XmlElement | undefined, name: string): string | undefined {
  const c = child(el, name)
  return c ? c.text.trim() : undefined
}

/** Breadth-first search for the first descendant named `name` (iterative, bounded by the parse limits). */
export function find(el: XmlElement, name: string): XmlElement | undefined {
  const queue: XmlElement[] = [el]
  for (let k = 0; k < queue.length; k++) {
    const cur = queue[k]
    if (cur.name === name) return cur
    for (const c of cur.children) queue.push(c)
  }
  return undefined
}

/** Every descendant named `name`, in document order (iterative). */
export function findAll(el: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = []
  const stack: XmlElement[] = [el]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur.name === name) out.push(cur)
    for (let k = cur.children.length - 1; k >= 0; k--) stack.push(cur.children[k])
  }
  return out
}
