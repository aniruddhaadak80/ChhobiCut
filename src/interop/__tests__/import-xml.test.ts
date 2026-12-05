import { describe, expect, it } from 'vitest'
import { buildTimeline, parseFCPXML, parseTimeline, parseXMEML, planImport, timelineKept, toFCPXML, toXMEML, XmlError, type InteropTimeline } from '../index'
import { parseXml } from '../xml'
import { InputLimitError, LIMITS } from '../../security/limits'

function fixture(fps = 30): InteropTimeline {
  return buildTimeline({
    name: 'Talk & <Demo>',
    fps,
    width: 1080,
    height: 1920,
    media: { name: 'talk take 1.mp4', duration: 10, width: 1920, height: 1080, hasVideo: true, hasAudio: true },
    kept: [
      { start: 0.5, end: 2.25 },
      { start: 3, end: 6.1 },
      { start: 7, end: 9.5 },
    ],
    markers: [
      { time: 0, name: 'Intro & "hello"', chapter: true },
      { time: 4, name: 'Part two', chapter: true },
    ],
  })
}

const close = (a: { start: number; end: number }[], b: { start: number; end: number }[]) => {
  expect(a.length).toBe(b.length)
  a.forEach((r, i) => {
    expect(r.start).toBeCloseTo(b[i].start, 2)
    expect(r.end).toBeCloseTo(b[i].end, 2)
  })
}

describe('FCPXML import', () => {
  for (const fps of [24, 25, 29.97, 30, 23.976]) {
    it(`round-trips our own FCPXML export at ${fps} fps`, () => {
      const tl = fixture(fps)
      const imported = parseTimeline('cut.fcpxml', toFCPXML(tl))
      expect(imported.format).toBe('fcpxml')
      expect(imported.name).toBe('Talk & <Demo>')
      expect(imported.fps).toBeCloseTo(fps, 2)
      close(planImport(imported, 'talk take 1.mp4', 10).kept, timelineKept(tl))
      expect(imported.markers.filter((m) => m.chapter).map((m) => m.name)).toEqual(['Intro & "hello"', 'Part two'])
    })
  }

  it('reads gaps, nested clips and skips lanes with a note', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE fcpxml>
<fcpxml version="1.9"><resources><format id="f" frameDuration="1/25s"/><asset id="a" name="cam.mov" src="file:///x/cam.mov"/></resources>
<library><event><project name="P"><sequence format="f"><spine>
<gap offset="0s" duration="2s"/>
<clip offset="2s" start="10s" duration="3s" name="c1"><video ref="a" offset="0s" duration="3s"/><title lane="1" offset="0s" duration="1s"/></clip>
<transition offset="5s" duration="1/25s"/>
<asset-clip ref="a" offset="5s" start="20s" duration="1s" enabled="0"/>
</spine></sequence></project></event></library></fcpxml>`
    const t = parseFCPXML(xml)
    expect(t.clips).toEqual([{ name: 'c1', media: 'file:///x/cam.mov', sourceIn: 10, sourceOut: 13, recordIn: 2 }])
    expect(t.fps).toBe(25)
    expect(t.warnings.join(' ')).toMatch(/lanes/)
    expect(t.warnings.join(' ')).toMatch(/Transitions/)
  })
})

describe('Premiere XML import', () => {
  for (const fps of [24, 25, 29.97, 30]) {
    it(`round-trips our own xmeml export at ${fps} fps`, () => {
      const tl = fixture(fps)
      const imported = parseTimeline('cut.xml', toXMEML(tl))
      expect(imported.format).toBe('xmeml')
      close(planImport(imported, 'talk take 1.mp4', 10).kept, timelineKept(tl))
      expect(imported.markers.map((m) => m.name)).toEqual(['Intro & "hello"', 'Part two'])
      expect(imported.markers.every((m) => m.chapter)).toBe(true)
    })
  }

  it('resolves file references by id and uses the previous end next to a transition', () => {
    const xml = `<xmeml version="5"><sequence><name>S</name><rate><timebase>25</timebase></rate><media><video><track>
<clipitem id="1"><name>a</name><start>0</start><end>50</end><in>100</in><out>150</out><file id="f1"><name>a.mov</name><pathurl>file://localhost/a.mov</pathurl></file></clipitem>
<transitionitem><start>40</start><end>60</end></transitionitem>
<clipitem id="2"><name>b</name><start>-1</start><end>-1</end><in>200</in><out>225</out><file id="f1"/></clipitem>
</track></video></media></sequence></xmeml>`
    const t = parseXMEML(xml)
    expect(t.clips).toEqual([
      { name: 'a', media: 'file://localhost/a.mov', sourceIn: 4, sourceOut: 6, recordIn: 0 },
      { name: 'b', media: 'file://localhost/a.mov', sourceIn: 8, sourceOut: 9, recordIn: 2 },
    ])
  })
})

describe('safe XML reader', () => {
  it('refuses entity declarations (billion laughs)', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><fcpxml>&lol2;</fcpxml>`
    expect(() => parseXml(bomb)).toThrow(XmlError)
    expect(() => parseTimeline('x.fcpxml', bomb)).toThrow(XmlError)
  })

  it('refuses external entities and external DTDs (XXE)', () => {
    expect(() => parseXml(`<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><x>&xxe;</x>`)).toThrow(XmlError)
    expect(() => parseXml(`<!DOCTYPE x SYSTEM "http://evil.example/x.dtd"><x/>`)).toThrow(XmlError)
    expect(() => parseXml(`<!DOCTYPE x PUBLIC "-//X//EN" "http://evil.example/x.dtd"><x/>`)).toThrow(XmlError)
    expect(() => parseXml(`<x>&custom;</x>`)).toThrow(XmlError)
  })

  it('decodes only built-in and numeric references', () => {
    const el = parseXml(`<!DOCTYPE x><x a="&lt;&#65;&#x42;&quot;"><![CDATA[<raw>&amp;]]>&amp;</x>`)
    expect(el.attrs.get('a')).toBe('<AB"')
    expect(el.text).toBe('<raw>&amp;&')
    expect(() => parseXml('<x>&#0;</x>')).toThrow(XmlError)
  })

  it('keeps hostile attribute names out of prototypes', () => {
    const el = parseXml('<x __proto__="1" constructor="2"/>')
    expect(el.attrs.get('__proto__')).toBe('1')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('caps depth, size and malformed input', () => {
    expect(() => parseXml('<a>'.repeat(LIMITS.xmlDepth + 1) + '</a>'.repeat(LIMITS.xmlDepth + 1))).toThrow(InputLimitError)
    expect(() => parseXml('<a/>', 3)).toThrow(InputLimitError)
    expect(() => parseXml('<a><b></a></b>')).toThrow(XmlError)
    expect(() => parseXml('<a/><b/>')).toThrow(XmlError)
    expect(() => parseXml('<a x=1/>')).toThrow(XmlError)
    expect(() => parseTimeline('big.xml', ' '.repeat(LIMITS.timelineChars + 1))).toThrow(InputLimitError)
  })
})
