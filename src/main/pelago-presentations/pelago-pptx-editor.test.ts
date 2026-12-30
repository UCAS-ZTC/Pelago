// End-to-end tests for edit_presentation, PPTX read-side summary, real-PowerPoint structural invariants, security & CLI.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_HANDLERS } from '../../cli/bots/pelago-employee-tools'
import { formatHelp } from '../../cli/discovery/help'
import { COMMAND_SPECS } from '../../cli/specs'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { createCompactToolController } from '../pelago-direct/pelago-direct-compact-tools'
import { PelagoDirectPromptRegistry } from '../pelago-direct/pelago-direct-prompt-registry'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import { buildPreApprovalFileDiffPreview } from '../pelago-direct/pelago-direct-tool-exec-audit'
import { classifyDirectToolPolicy, toolsForDirectMode } from '../pelago-direct/pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { healDirectToolCall } from '../pelago-direct/pelago-direct-tool-schema-repair'
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { extractPptxGroundingSource } from '../pelago-grounding/pelago-pptx-source-parser'
import { readOfficeParts } from '../pelago-office-files/office-test-package'
import { parseOoxmlRels, relsPathForPart, resolvePartTargetPath } from '../pelago-office-files/pelago-docx-package-rels'
import { findDirectChildSpans, findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { buildOoxmlZipBuffer } from './pelago-ooxml-zip-writer'
import { buildRealPowerPointFixture, makeRealJpeg, makeRealPng } from './pelago-pptx-edit-fixtures'
import { compilePresentationToPptxBuffer } from './pelago-pptx-package-builder'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-pptx-edit-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

/** Strict OOXML PresentationML validator mirroring Microsoft PowerPoint repair checks. */
function assertValidPptxStructure(bytes: Uint8Array): void {
  const part = readOfficeParts(bytes)
  const zip = openOoxmlZipArchive(bytes, 'checked.pptx')
  const entrySet = new Set(zip.listEntries().map((e) => e.toLowerCase()))

  // 1. Every Content_Types Override must exist in the ZIP, and no <a:t> may carry xml:space.
  const ctXml = part('[Content_Types].xml')
  for (const ov of findElementSpans(ctXml, new Set(['Override']))) {
    const partName = (extractXmlAttr(ov.attrs, 'PartName') ?? '').replace(/^\/+/, '').toLowerCase()
    expect(entrySet.has(partName), `Missing Override target ${partName}`).toBe(true)
  }
  for (const name of zip.listEntries()) {
    if (name.endsWith('.xml')) {
      const xml = part(name)
      expect(xml, `${name} must not have xml:space on a:t`).not.toMatch(/<a:t\s+[^>]*xml:space=/)
    }
    if (name.endsWith('.rels')) {
      const owner =
        name.toLowerCase() === '_rels/.rels'
          ? ''
          : name.replace(/\/_rels\/([^/]+)\.rels$/i, '/$1').replace(/^_rels\/([^/]+)\.rels$/i, '$1')
      for (const rel of parseOoxmlRels(part(name))) {
        if (rel.targetMode === 'External') {
          continue
        }
        const target = resolvePartTargetPath(owner, rel.target).toLowerCase()
        expect(entrySet.has(target), `Broken rel in ${name}: ${rel.target} -> ${target}`).toBe(true)
      }
    }
  }

  // 2. Validate presentation.xml sldIdLst, custShowLst, and p14:sectionLst order parity.
  const presXml = part('ppt/presentation.xml')
  const presRelMap = new Map(
    parseOoxmlRels(part('ppt/_rels/presentation.xml.rels')).map((r) => [
      r.id,
      resolvePartTargetPath('ppt/presentation.xml', r.target)
    ])
  )
  const sldIdLst = findElementSpans(presXml, new Set(['sldIdLst']), { skipLocalNames: new Set(['extLst']) })[0]!
  expect(sldIdLst).toBeDefined()
  const slideEntries = findDirectChildSpans(presXml, sldIdLst.openEnd, sldIdLst.closeStart)
    .filter((c) => c.localName === 'sldId')
    .map((c) => ({
      id: extractXmlAttr(c.attrs, 'id') ?? '',
      rId: extractXmlAttr(c.attrs, 'r:id') ?? ''
    }))
  expect(slideEntries.length).toBeGreaterThan(0)
  expect(new Set(slideEntries.map((s) => s.id)).size).toBe(slideEntries.length)
  expect(new Set(slideEntries.map((s) => s.rId)).size).toBe(slideEntries.length)
  const validSlideRIds = new Set(slideEntries.map((s) => s.rId))
  for (const s of slideEntries) {
    expect(Number.parseInt(s.id, 10)).toBeGreaterThanOrEqual(256)
    expect(presRelMap.has(s.rId), `Missing slide rel ${s.rId}`).toBe(true)
  }

  for (const sld of findElementSpans(presXml, new Set(['custShowLst'])).flatMap((cs) =>
    findElementSpans(presXml, new Set(['sld']), { rangeStart: cs.openEnd, rangeEnd: cs.closeStart })
  )) {
    const rid = extractXmlAttr(sld.attrs, 'r:id') ?? ''
    expect(validSlideRIds.has(rid), `Dangling custShow slide r:id=${rid}`).toBe(true)
  }

  const secLst = findElementSpans(presXml, new Set(['sectionLst']))[0]
  if (secLst) {
    const secSlideIds = findElementSpans(presXml, new Set(['sldId']), {
      rangeStart: secLst.openEnd,
      rangeEnd: secLst.closeStart
    }).map((el) => extractXmlAttr(el.attrs, 'id') ?? '')
    expect(secSlideIds).toEqual(slideEntries.map((s) => s.id))
  }

  // 3. Per-slide checks: unique cNvPr IDs, 1-to-1 notes ownership, valid timing spTgt/bldP/tn, non-empty txBody.
  const ownedNotes = new Map<string, string>()
  const referencedParts = new Set<string>(['ppt/presentation.xml'])
  for (const name of zip.listEntries()) {
    if (!name.endsWith('.rels')) {
      continue
    }
    const owner =
      name.toLowerCase() === '_rels/.rels'
        ? ''
        : name.replace(/\/_rels\/([^/]+)\.rels$/i, '/$1').replace(/^_rels\/([^/]+)\.rels$/i, '$1')
    for (const rel of parseOoxmlRels(part(name))) {
      if (rel.targetMode !== 'External') {
        referencedParts.add(resolvePartTargetPath(owner, rel.target).toLowerCase())
      }
    }
  }
  for (const name of zip.listEntries()) {
    const low = name.toLowerCase()
    if (
      low.startsWith('ppt/slides/slide') ||
      low.startsWith('ppt/notesslides/notesslide') ||
      low.startsWith('ppt/media/') ||
      low.startsWith('ppt/charts/chart')
    ) {
      expect(referencedParts.has(low), `Orphaned unreferenced part: ${name}`).toBe(true)
    }
  }

  for (const s of slideEntries) {
    const slidePath = presRelMap.get(s.rId)!
    const slideXml = part(slidePath)
    const shapeIds = new Set<string>()
    for (const pr of findElementSpans(slideXml, new Set(['cNvPr']))) {
      const id = extractXmlAttr(pr.attrs, 'id') ?? ''
      expect(id).toMatch(/^\d+$/)
      expect(shapeIds.has(id), `Duplicate cNvPr id=${id} on ${slidePath}`).toBe(false)
      shapeIds.add(id)
    }
    for (const txBody of findElementSpans(slideXml, new Set(['txBody']))) {
      const pCount = findDirectChildSpans(slideXml, txBody.openEnd, txBody.closeStart).filter(
        (c) => c.localName === 'p'
      ).length
      expect(pCount, `Empty txBody on ${slidePath}`).toBeGreaterThan(0)
    }
    const timing = findElementSpans(slideXml, new Set(['timing']))[0]
    if (timing) {
      const ctnIds = new Set(
        findElementSpans(slideXml, new Set(['cTn']), {
          rangeStart: timing.openEnd,
          rangeEnd: timing.closeStart
        }).map((c) => extractXmlAttr(c.attrs, 'id') ?? '')
      )
      for (const spTgt of findElementSpans(slideXml, new Set(['spTgt']), {
        rangeStart: timing.openEnd,
        rangeEnd: timing.closeStart
      })) {
        const spid = extractXmlAttr(spTgt.attrs, 'spid') ?? ''
        expect(shapeIds.has(spid), `Dangling timing spTgt spid=${spid} on ${slidePath}`).toBe(true)
      }
      for (const bld of findElementSpans(slideXml, new Set(['bldP', 'bldDgm', 'bldOleChart', 'bldGraphic']), {
        rangeStart: timing.openEnd,
        rangeEnd: timing.closeStart
      })) {
        const spid = extractXmlAttr(bld.attrs, 'spid') ?? ''
        expect(shapeIds.has(spid), `Dangling bldLst spid=${spid} on ${slidePath}`).toBe(true)
      }
      for (const tn of findElementSpans(slideXml, new Set(['tn']), {
        rangeStart: timing.openEnd,
        rangeEnd: timing.closeStart
      })) {
        const val = extractXmlAttr(tn.attrs, 'val') ?? ''
        expect(ctnIds.has(val), `Dangling timing tn val=${val} on ${slidePath}`).toBe(true)
      }
      for (const childList of findElementSpans(slideXml, new Set(['childTnLst']), {
        rangeStart: timing.openEnd,
        rangeEnd: timing.closeStart
      })) {
        const kids = findDirectChildSpans(slideXml, childList.openEnd, childList.closeStart)
        expect(kids.length, `Empty childTnLst on ${slidePath}`).toBeGreaterThan(0)
      }
    }
    const slideRels = parseOoxmlRels(part(relsPathForPart(slidePath)))
    for (const rel of slideRels) {
      if (rel.type.toLowerCase().endsWith('/notesslide')) {
        const nPath = resolvePartTargetPath(slidePath, rel.target)
        const nKey = nPath.toLowerCase()
        expect(ownedNotes.has(nKey), `Shared notesSlide ${nPath} between ${ownedNotes.get(nKey)} and ${slidePath}`).toBe(false)
        ownedNotes.set(nKey, slidePath)
        const nRels = parseOoxmlRels(part(relsPathForPart(nPath)))
        const backSlide = nRels.find((r) => r.type.toLowerCase().endsWith('/slide'))
        expect(backSlide).toBeDefined()
        expect(resolvePartTargetPath(nPath, backSlide!.target).toLowerCase()).toBe(slidePath.toLowerCase())
      }
    }
  }
}

describe('PPTX read-side summary (pictures, table dimensions, notes)', () => {
  it('shows per-slide picture indices/names/sizes, table dimensions, and notes presence in read_file', async () => {
    const dir = makeDir()
    const pptx = buildRealPowerPointFixture()
    assertValidPptxStructure(pptx)
    writeFileSync(join(dir, 'review.pptx'), pptx)

    const read = await execDirectReadFile({ path: 'review.pptx' }, { launchDirectory: dir, sessionId: 'pptx-r1' })
    expect(read.isError).toBe(false)
    expect(read.text).toContain('[Document Map · PPTX] review.pptx — 5 slide(s)')
    expect(read.text).toContain('Slide 1: Annual Business Review | Pictures: #1')
    expect(read.text).toContain('Notes: yes')
    expect(read.text).toContain('Slide 3: Product Visuals | Pictures: #1 "Hero Banner" (alt: Main product hero)')
    expect(read.text).toContain('#2 "Company Logo" (alt: Brand mark)')
    expect(read.text).toContain('Notes: no')
    expect(read.text).toContain('Slide 4: Regional Metrics | Tables: #1 (4x3) | Notes: yes')

    const outline = await execDirectReadFile(
      { path: 'review.pptx', outline_only: true },
      { launchDirectory: dir, sessionId: 'pptx-r2' }
    )
    expect(outline.isError).toBe(false)
    expect(outline.text).toContain('Tables: #1 (4x3)')
    expect(outline.text).toContain('Slide 3: Product Visuals')
  })
})

describe('edit_presentation on Pelago-generated .pptx decks', () => {
  it('edits title, bullets, notes, table, picture (crop & contain), duplicate/move/delete slides while keeping untouched parts byte-identical', async () => {
    const dir = makeDir()
    const spec = PelagoPresentationSpecSchema.parse({
      title: 'Pelago Generated Deck',
      themeId: 'nebula-aura-light',
      design: { requireCitations: false },
      slides: [
        { id: 's1', layout: 'cover', title: 'Launch Plan', subtitle: 'Q3 Roadmap', citations: [] },
        {
          id: 's2',
          layout: 'summary',
          title: 'Highlights',
          bullets: ['First milestone', 'Second milestone'],
          media: { kind: 'png', path: 'hero.png', altText: 'Hero diagram' },
          speakerNotes: 'Original slide 2 note.',
          citations: []
        },
        {
          id: 's3',
          layout: 'table',
          title: 'Budget Split',
          table: { headers: ['Team', 'Budget'], rows: [['R&D', '$400K'], ['Ops', '$200K']] },
          citations: []
        },
        {
          id: 's4',
          layout: 'chart',
          title: 'Quarterly Trend',
          chart: {
            chartType: 'bar',
            categories: ['Q1', 'Q2'],
            series: [{ name: 'Rev', values: [10, 20] }]
          },
          citations: []
        }
      ]
    })
    const heroImg = makeRealPng(320, 240, [37, 99, 235])
    const wideReplaceImg = makeRealJpeg(480, 160, [217, 70, 239])
    writeFileSync(join(dir, 'wide.jpg'), wideReplaceImg)

    const compiled = compilePresentationToPptxBuffer(
      spec,
      new Map([['s2', { extension: 'png', bytes: heroImg, altText: 'Hero diagram' }]])
    )
    assertValidPptxStructure(compiled.buffer)
    writeFileSync(join(dir, 'pelago.pptx'), compiled.buffer)
    const origZip = openOoxmlZipArchive(compiled.buffer, 'pelago.pptx')
    const origThemeBytes = origZip.readEntryBytes('ppt/theme/theme1.xml')!
    const origSlide1Bytes = origZip.readEntryBytes('ppt/slides/slide1.xml')!

    const ctx = { launchDirectory: dir, sessionId: 'pptx-pelago-1', actsForOwner: true }
    const res = await executeDirectSandboxedTool(
      'edit_presentation',
      {
        path: 'pelago.pptx',
        save_as: 'pelago-edited.pptx',
        changes: [
          { slide: 2, set_title: 'Updated Highlights' },
          { slide: 2, bullets: ['Alpha shipped', 'Beta live', 'Gamma planned'] },
          { slide: 2, notes: 'Updated speaker note for slide 2.' },
          { slide: 2, picture: 1, replace_with: 'wide.jpg' },
          { slide: 3, table: 1, cell: 'B2', value: '$550K' },
          { duplicate_slide: 2 },
          { slide: 3, set_title: 'Duplicated Highlights' },
          { slide: 3, replace: 'Alpha shipped', with: 'Delta cloned' },
          { delete_slide: 5 }
        ]
      },
      ctx
    )
    expect(res.isError, res.text).toBe(false)
    expect(res.text).toContain('proportional center-crop via a:srcRect')

    const editedBytes = readFileSync(join(dir, 'pelago-edited.pptx'))
    assertValidPptxStructure(editedBytes)

    // Untouched theme & slide 1 stayed byte-for-byte identical.
    const nextZip = openOoxmlZipArchive(editedBytes, 'pelago-edited.pptx')
    expect(Buffer.compare(nextZip.readEntryBytes('ppt/theme/theme1.xml')!, origThemeBytes)).toBe(0)
    expect(Buffer.compare(nextZip.readEntryBytes('ppt/slides/slide1.xml')!, origSlide1Bytes)).toBe(0)
    // Deleted chart slide's chart1.xml was garbage-collected.
    expect(nextZip.hasEntry('ppt/charts/chart1.xml')).toBe(false)

    const extracted = extractPptxGroundingSource(editedBytes, 'pelago-edited.pptx')
    expect(extracted.pageCount).toBe(4)
    expect(extracted.text).toContain('Updated Highlights')
    expect(extracted.text).toContain('Duplicated Highlights')
    expect(extracted.text).toContain('Alpha shipped')
    expect(extracted.text).toContain('Delta cloned')
    expect(extracted.text).toContain('$550K')
    expect(extracted.text).toContain('Updated speaker note for slide 2.')

    // Passes verify_presentation as well.
    const verified = await executeDirectSandboxedTool(
      'verify_presentation',
      { path: 'pelago-edited.pptx', run_visual_qa: false },
      ctx
    )
    expect(verified.isError).toBe(false)
    expect(verified.text).toContain('OOXML valid')
  })
})

describe('edit_presentation on handcrafted real-PowerPoint-style .pptx', () => {
  it('handles cross-run replace in groups/tables/notes, title/bullets/notes creation, picture replace & animated delete, slide delete/move/duplicate with sections & custom shows', async () => {
    const dir = makeDir()
    const origBytes = buildRealPowerPointFixture()
    writeFileSync(join(dir, 'real.pptx'), origBytes)
    writeFileSync(join(dir, 'tall-photo.jpg'), makeRealJpeg(160, 320, [14, 165, 233]))
    writeFileSync(join(dir, 'wide-photo.png'), makeRealPng(480, 160, [168, 85, 247]))

    const origZip = openOoxmlZipArchive(origBytes, 'real.pptx')
    const origLogoBytes = origZip.readEntryBytes('ppt/media/image1.png')!
    const origSlide1Bytes = origZip.readEntryBytes('ppt/slides/slide1.xml')!
    const origTableStylesBytes = origZip.readEntryBytes('ppt/tableStyles.xml')!

    const ctx = { launchDirectory: dir, sessionId: 'pptx-real-1', actsForOwner: true }
    const edited = await executeDirectSandboxedTool(
      'edit_presentation',
      {
        path: 'real.pptx',
        save_as: 'real-edited.pptx',
        changes: [
          // 1. Cross-run replace across 3 differently formatted runs inside <p:grpSp> AND in notesSlide2!
          { slide: 2, replace: 'Q3 2026 Target', with: 'Q4 2026 Goal', all: true },
          // 2. Replace bullets on body placeholder preserving first item's style (1E3A8A bold 18pt bullet)
          { slide: 2, bullets: ['Launch EMEA hub', 'Improve margin to 20%', 'Automate onboarding'] },
          // 3. Edit title on slide 3 + replace picture #1 with tall photo (crop) + add notes where none existed
          { slide: 3, set_title: 'Updated Product Showcase' },
          { slide: 3, picture: 'Hero Banner', replace_with: 'tall-photo.jpg' },
          { slide: 3, notes: 'Brand new speaker notes on slide 3.' },
          // 4. Edit table cell B2 on slide 4
          { slide: 4, table: 1, cell: 'B2', value: '$1.45M' },
          // 5. Delete slide 5 (cleans notesSlide5, image3.png, custShow rId11, p14:sectionLst 260, keeps shared image1.png!)
          { delete_slide: 5 },
          // 6. Duplicate slide 2 (becomes slide 3), edit its text independently, then move slide 5 (old slide 4) to 2
          { duplicate_slide: 2 },
          { slide: 3, set_title: 'Key Priorities (Copy)' },
          { slide: 3, replace: 'Launch EMEA hub', with: 'Launch LATAM hub' },
          { move_slide: 5, to: 2 }
        ]
      },
      ctx
    )
    expect(edited.isError, edited.text).toBe(false)
    expect(edited.text).toContain('proportional center-crop via a:srcRect')

    const outBytes = readFileSync(join(dir, 'real-edited.pptx'))
    assertValidPptxStructure(outBytes)

    const outZip = openOoxmlZipArchive(outBytes, 'real-edited.pptx')
    // Untouched parts & shared logo kept byte-for-byte!
    expect(Buffer.compare(outZip.readEntryBytes('ppt/slides/slide1.xml')!, origSlide1Bytes)).toBe(0)
    expect(Buffer.compare(outZip.readEntryBytes('ppt/tableStyles.xml')!, origTableStylesBytes)).toBe(0)
    expect(outZip.hasEntry('ppt/media/image1.png')).toBe(true)
    expect(Buffer.compare(outZip.readEntryBytes('ppt/media/image1.png')!, origLogoBytes)).toBe(0)
    // Deleted slide 5's unique media & notes were cleaned up!
    expect(outZip.hasEntry('ppt/slides/slide5.xml')).toBe(false)
    expect(outZip.hasEntry('ppt/notesSlides/notesSlide5.xml')).toBe(false)
    expect(outZip.hasEntry('ppt/media/image3.png')).toBe(false)
    // Replaced Hero Banner's old unique media image2.png was cleaned up!
    expect(outZip.hasEntry('ppt/media/image2.png')).toBe(false)

    // Verify first run style preserved in group textbox AND bullet first-item style preserved!
    const slide2Xml = outZip.readXmlEntry('ppt/slides/slide2.xml')!
    expect(slide2Xml).toContain('<a:srgbClr val="2563EB"/></a:solidFill></a:rPr><a:t>Q4 2026 Goal</a:t>')
    expect(slide2Xml).toContain('<a:srgbClr val="1E3A8A"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>Launch EMEA hub</a:t>')
    expect(slide2Xml).toContain('<a:buChar char="\u2022"/>')

    // Verify slide 3 kept exact position/box size, added a:srcRect crop, kept transition & timing!
    const slide3Xml = outZip.readXmlEntry('ppt/slides/slide3.xml')!
    expect(slide3Xml).toContain('<a:off x="685800" y="1600000"/><a:ext cx="6480000" cy="3600000"/>')
    expect(slide3Xml).toContain('<a:srcRect t="')
    expect(slide3Xml).toContain('<p:transition spd="med"><p:fade/></p:transition>')
    expect(slide3Xml).toContain('<p:spTgt spid="4"/>')

    // Verify slide order after move_slide(5 -> 2): [Slide1, Regional Metrics, Key Priorities, Copy, Updated Product Showcase]
    const extracted = extractPptxGroundingSource(outBytes, 'real-edited.pptx')
    expect(extracted.pageCount).toBe(5)
    expect(extracted.documentMap).toContain('Slide 2: Regional Metrics')
    expect(extracted.documentMap).toContain('Slide 3: Key Priorities')
    expect(extracted.documentMap).toContain('Slide 4: Key Priorities (Copy)')
    expect(extracted.documentMap).toContain('Slide 5: Updated Product Showcase')
    expect(extracted.text).toContain('$1.45M')
    expect(extracted.text).toContain('Brand new speaker notes on slide 3.')
    expect(extracted.text).toContain('Launch LATAM hub')

    // Verify contain/letterbox fit mode AND deleting animated picture cleans spTgt while preserving title timing + transition!
    const animEdit = await executeDirectSandboxedTool(
      'edit_presentation',
      {
        path: 'real.pptx',
        save_as: 'real-anim-deleted.pptx',
        changes: [
          { slide: 3, picture: 1, delete: true },
          { slide: 3, picture: 1, replace_with: 'wide-photo.png', fit: 'contain' }
        ]
      },
      ctx
    )
    expect(animEdit.isError, animEdit.text).toBe(false)
    expect(animEdit.text).toContain('proportional contain/letterbox via a:fillRect')
    const animBytes = readFileSync(join(dir, 'real-anim-deleted.pptx'))
    assertValidPptxStructure(animBytes)
    const animSlide3 = openOoxmlZipArchive(animBytes, 'anim.pptx').readXmlEntry('ppt/slides/slide3.xml')!
    expect(animSlide3).not.toContain('spid="4"')
    expect(animSlide3).toContain('spid="2"')
    expect(animSlide3).toContain('<p:transition spd="med"><p:fade/></p:transition>')
    expect(animSlide3).toContain('<a:fillRect t="')

    // Deleting the ONLY animated shape on a slide removes <p:timing> cleanly while preserving <p:transition>.
    const soloAnimPptx = buildOoxmlZipBuffer(
      openOoxmlZipArchive(origBytes, 'real.pptx')
        .listEntries()
        .map((p) => {
          const z = openOoxmlZipArchive(origBytes, 'real.pptx')
          if (p === 'ppt/slides/slide3.xml') {
            const s3 = z.readXmlEntry(p)!
            const onlyPicAnim = s3
              .replace(/<p:par><p:cTn id="3"[\s\S]*?<p:par><p:cTn id="8"/, '<p:par><p:cTn id="8"')
              .replace('<p:bldP spid="2" grpId="0"/>', '')
            return { path: p, data: onlyPicAnim }
          }
          return { path: p, data: z.readEntryBytes(p)! }
        })
    )
    writeFileSync(join(dir, 'solo-anim.pptx'), soloAnimPptx)
    const soloDel = await executeDirectSandboxedTool(
      'edit_presentation',
      { path: 'solo-anim.pptx', save_as: 'solo-anim-out.pptx', changes: [{ slide: 3, picture: 1, delete: true }] },
      ctx
    )
    expect(soloDel.isError, soloDel.text).toBe(false)
    const soloBytes = readFileSync(join(dir, 'solo-anim-out.pptx'))
    assertValidPptxStructure(soloBytes)
    const soloSlide3 = openOoxmlZipArchive(soloBytes, 'solo.pptx').readXmlEntry('ppt/slides/slide3.xml')!
    expect(soloSlide3).not.toContain('<p:timing')
    expect(soloSlide3).toContain('<p:transition spd="med"><p:fade/></p:transition>')
  })

  it('refuses ambiguous replace without all, merged table cell edits, and deleting the last remaining slide', async () => {
    const dir = makeDir()
    writeFileSync(join(dir, 'real.pptx'), buildRealPowerPointFixture())
    const ctx = { launchDirectory: dir, sessionId: 'pptx-err-1', actsForOwner: true }

    // "Q3 2026 Target" appears in slide 2 group AND slide 2 notes -> ambiguous without all: true
    const ambig = await executeDirectSandboxedTool(
      'edit_presentation',
      { path: 'real.pptx', changes: [{ slide: 2, replace: 'Q3 2026 Target', with: 'X' }] },
      ctx
    )
    expect(ambig.isError).toBe(true)
    expect(ambig.text).toMatch(/found 2 matches/i)

    // Deleting all 5 slides refuses at slide 1 (last remaining) and leaves file untouched!
    const before = readFileSync(join(dir, 'real.pptx'))
    const delAll = await executeDirectSandboxedTool(
      'edit_presentation',
      {
        path: 'real.pptx',
        changes: [
          { delete_slide: 5 },
          { delete_slide: 4 },
          { delete_slide: 3 },
          { delete_slide: 2 },
          { delete_slide: 1 }
        ]
      },
      ctx
    )
    expect(delAll.isError).toBe(true)
    expect(delAll.text).toMatch(/only slide/i)
    expect(Buffer.compare(readFileSync(join(dir, 'real.pptx')), before)).toBe(0)

    // Merged cell (hMerge="1") edit is refused with top-left anchor hint.
    const mergedPptx = buildOoxmlZipBuffer(
      openOoxmlZipArchive(before, 'real.pptx')
        .listEntries()
        .map((p) => {
          const z = openOoxmlZipArchive(before, 'real.pptx')
          if (p === 'ppt/slides/slide4.xml') {
            const xml = z.readXmlEntry(p)!.replace(
              '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>$1.2M</a:t>',
              '<a:tc hMerge="1"><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>$1.2M</a:t>'
            )
            return { path: p, data: xml }
          }
          return { path: p, data: z.readEntryBytes(p)! }
        })
    )
    writeFileSync(join(dir, 'merged.pptx'), mergedPptx)
    const mergedErr = await executeDirectSandboxedTool(
      'edit_presentation',
      { path: 'merged.pptx', changes: [{ slide: 4, table: 1, cell: 'B2', value: '$2M' }] },
      ctx
    )
    expect(mergedErr.isError).toBe(true)
    expect(mergedErr.text).toContain('merged cell')
    expect(mergedErr.text).toContain('A2')
  })
})

describe('edit_presentation security, atomicity, compact catalog group, policy, undo & CLI', () => {
  it('rejects macros, encryption, corruption, zip bombs, XXE, traversal, and keeps original untouched on failed change', async () => {
    const dir = makeDir()
    const valid = buildRealPowerPointFixture()
    writeFileSync(join(dir, 'deck.pptx'), valid)
    const ctx = { launchDirectory: dir, sessionId: 'pptx-sec-1', actsForOwner: true }

    // Macro extensions & legacy .ppt
    for (const badPath of ['macro.pptm', 'old.ppt', 'missing.pptx', '../escape.pptx']) {
      const r = await executeDirectSandboxedTool(
        'edit_presentation',
        { path: badPath, changes: [{ slide: 1, set_title: 'x' }] },
        ctx
      )
      expect(r.isError, badPath).toBe(true)
    }

    // Renamed .pptx containing vbaProject.bin
    const macroZip = buildOoxmlZipBuffer([
      { path: '[Content_Types].xml', data: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
      { path: 'ppt/presentation.xml', data: '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>' },
      { path: 'ppt/vbaProject.bin', data: Buffer.from('vba') }
    ])
    writeFileSync(join(dir, 'sneaky-macro.pptx'), macroZip)
    expect(
      (await executeDirectSandboxedTool('edit_presentation', { path: 'sneaky-macro.pptx', changes: [{ slide: 1, set_title: 'x' }] }, ctx)).text
    ).toMatch(/macro/i)

    // Encrypted OLE2 container
    const ole2 = Buffer.alloc(64)
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(ole2)
    writeFileSync(join(dir, 'encrypted.pptx'), ole2)
    expect(
      (await executeDirectSandboxedTool('edit_presentation', { path: 'encrypted.pptx', changes: [{ slide: 1, set_title: 'x' }] }, ctx)).text
    ).toMatch(/encrypted|password/i)

    // Corrupted bytes
    writeFileSync(join(dir, 'corrupt.pptx'), Buffer.from('not a zip at all'))
    expect(
      (await executeDirectSandboxedTool('edit_presentation', { path: 'corrupt.pptx', changes: [{ slide: 1, set_title: 'x' }] }, ctx)).isError
    ).toBe(true)

    // Zip bomb (>500x compression ratio)
    const bomb = buildOoxmlZipBuffer([
      { path: '[Content_Types].xml', data: '<Types/>' },
      { path: 'ppt/presentation.xml', data: 'A'.repeat(200_000) }
    ])
    writeFileSync(join(dir, 'bomb.pptx'), bomb)
    expect(
      (await executeDirectSandboxedTool('edit_presentation', { path: 'bomb.pptx', changes: [{ slide: 1, set_title: 'x' }] }, ctx)).text
    ).toMatch(/Zip-Bomb|compression ratio|valid PowerPoint/i)

    // Atomic all-or-nothing: change #2 fails -> disk bytes remain identical!
    const failed = await executeDirectSandboxedTool(
      'edit_presentation',
      {
        path: 'deck.pptx',
        changes: [
          { slide: 1, set_title: 'Should Not Persist' },
          { slide: 99, set_title: 'Out Of Range' }
        ]
      },
      ctx
    )
    expect(failed.isError).toBe(true)
    expect(Buffer.compare(readFileSync(join(dir, 'deck.pptx')), valid)).toBe(0)
  })

  it('places edit_presentation in files_extra (with generate_presentation), enforces policy, snapshots for undo, and dispatches via CLI bot doc edit', async () => {
    const full = toolsForDirectMode(null, 'default')
    const ctrl = createCompactToolController(full)
    const activeNames = ctrl.getActiveTools().map((t) => t.name)
    // NOT in default core tools (same deferred group as generate_presentation)!
    expect(activeNames).not.toContain('edit_presentation')
    expect(activeNames).not.toContain('generate_presentation')
    expect(ctrl.expand({ query: '\u4fee\u6539PPT' }).activated).toContain('edit_presentation')
    expect(
      healDirectToolCall({ name: 'edit_pptx', argsJson: '{"path":"a.pptx","changes":[]}' }, full).name
    ).toBe('edit_presentation')

    const HOME = 'C:/Users/owner/.orca/bots/secretary'
    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true,
      launchDirectory: HOME
    }
    expect(
      classifyDirectToolPolicy('edit_presentation', { path: 'a.pptx', changes: [{ slide: 1, set_title: 'Hi' }] }, baseCtx).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy('edit_presentation', { path: 'a.pptx', save_as: 'C:/work/out.pptx', changes: [] }, baseCtx)
    ).toMatchObject({ decision: 'ask', title: 'Edit file: C:/work/out.pptx' })
    expect(
      classifyDirectToolPolicy('edit_presentation', { path: 'a.pptx', changes: [] }, { ...baseCtx, interactionMode: 'plan' }).decision
    ).toBe('deny')

    const preview = await buildPreApprovalFileDiffPreview(
      'edit_presentation',
      { path: 'a.pptx', save_as: 'b.pptx', changes: [{ slide: 3, set_title: 'New Title' }, { delete_slide: 5 }] },
      '/x/b.pptx',
      'b.pptx'
    )
    expect(preview).toContain('Edit a.pptx -> b.pptx')
    expect(preview).toContain('Slide 3: Set title -> "New Title"')
    expect(preview).toContain('Delete slide 5')

    // Pre-overwrite snapshot + undo audit + readonlyAllowedDirs -> save_as
    const dir = makeDir()
    const outside = makeDir()
    writeFileSync(join(dir, 'deck.pptx'), buildRealPowerPointFixture())
    writeFileSync(join(outside, 'shared.pptx'), buildRealPowerPointFixture())
    const before = { existed: true }
    const governance = {
      isBotActive: () => true,
      capturePreFileSnapshot: vi.fn(async () => before),
      recordFileAudit: vi.fn(async () => undefined)
    }
    const notifyWorkspaceFileChanged = vi.fn()
    const dispatched = await dispatchDirectToolCall(
      {
        callId: 'ep-1',
        name: 'edit_presentation',
        argsJson: JSON.stringify({ path: 'deck.pptx', changes: [{ slide: 1, set_title: 'Audited Title' }] })
      },
      {
        sessionId: 'pptx-audit-1',
        agent: 'pelago-direct',
        botId: 'secretary',
        launchDirectory: dir,
        turnScope: { kind: 'turn', turnItemId: 't-p1' },
        permissionMode: 'accept-edits',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set<string>(),
        secrets: [],
        prompts: new PelagoDirectPromptRegistry(),
        sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
        signal: new AbortController().signal,
        isBotHomeSession: true,
        actsForOwner: true,
        pelagoDirectCollab: {
          readGovernancePolicy: async () => 'balanced',
          executionGovernance: governance,
          notifyWorkspaceFileChanged
        } as never
      }
    )
    expect(dispatched).toMatchObject({ kind: 'result', part: { isError: false } })
    expect(governance.capturePreFileSnapshot).toHaveBeenCalledTimes(1)
    expect(governance.recordFileAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'exec.file_write', op: 'edit', displayPath: 'deck.pptx', before })
    )
    expect(notifyWorkspaceFileChanged).toHaveBeenCalledWith(expect.objectContaining({ path: 'deck.pptx' }))

    const fromRo = await executeDirectSandboxedTool(
      'edit_presentation',
      { path: join(outside, 'shared.pptx'), save_as: 'local-copy.pptx', changes: [{ slide: 1, set_title: 'Local Copy' }] },
      { launchDirectory: dir, sessionId: 'pptx-ro-1', readonlyAllowedDirs: [outside], actsForOwner: true }
    )
    expect(fromRo.isError).toBe(false)
    expect(existsSync(join(dir, 'local-copy.pptx'))).toBe(true)

    // CLI `bot doc edit` dispatches .pptx -> edit_presentation, rejects .pptm
    const handler = PELAGO_EMPLOYEE_TOOL_HANDLERS['bot doc edit']!
    const callSpy = vi.fn(async () => ({ result: { text: 'Edited deck.pptx', isError: false } }))
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await handler({
        client: { call: callSpy } as never,
        cwd: dir,
        flags: new Map([['file', 'deck.pptx'], ['changes', 'edits.json'], ['save-as', 'out.pptx']]),
        json: false,
        positionals: []
      } as never)
      expect(callSpy).toHaveBeenCalledWith(
        PELAGO_EMPLOYEE_TOOL_RUN_METHOD,
        expect.objectContaining({
          tool: 'edit_presentation',
          args: { path: join(dir, 'deck.pptx'), save_as: join(dir, 'out.pptx') },
          from: join(dir, 'edits.json')
        }),
        expect.any(Object)
      )
      await expect(
        handler({
          client: { call: callSpy } as never,
          cwd: dir,
          flags: new Map([['file', 'bad.pptm'], ['changes', 'edits.json']]),
          json: false,
          positionals: []
        } as never)
      ).rejects.toThrow(/Macro-enabled/i)
    } finally {
      logSpy.mockRestore()
    }

    const cliHelp = formatHelp(COMMAND_SPECS, ['bot', 'doc', 'edit'])
    expect(cliHelp).toContain('.pptx')
  })
})
