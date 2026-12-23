export interface MotionViolation {
  file: string
  line: number
  source: string
  reason: string
}

interface CssBlock {
  css: string
  startLine: number
}

function getLineNumberAt(text: string, index: number, baseLine = 1): number {
  let line = baseLine
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++
  }
  return line
}

function collectExemptLines(text: string): Set<number> {
  const exempt = new Set<number>()
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (/motion-exempt/i.test(lines[i])) {
      exempt.add(i + 1)
    }
  }
  return exempt
}

function isLineExempt(exemptLines: Set<number>, line: number, declStartLine?: number): boolean {
  if (exemptLines.has(line) || exemptLines.has(line - 1)) return true
  if (declStartLine !== undefined) {
    if (exemptLines.has(declStartLine) || exemptLines.has(declStartLine - 1)) return true
  }
  return false
}

function extractCssBlocks(text: string, fileName: string): CssBlock[] {
  if (fileName.endsWith('.css')) {
    return [{ css: text, startLine: 1 }]
  }
  if (!fileName.endsWith('.vue')) {
    return []
  }

  const blocks: CssBlock[] = []
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
  let m: RegExpExecArray | null
  while ((m = styleRe.exec(text)) !== null) {
    const innerOffset = m.index + m[0].indexOf('>') + 1
    blocks.push({
      css: m[1],
      startLine: getLineNumberAt(text, innerOffset, 1)
    })
  }

  // Also check inline HTML style="..." attributes outside <script> and <style>
  const stripped = text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (s) => s.replace(/[^\n]/g, ' '))
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (s) => s.replace(/[^\n]/g, ' '))

  const inlineStyleRe = /\bstyle\s*=\s*"([^"]*)"/gi
  while ((m = inlineStyleRe.exec(stripped)) !== null) {
    const innerOffset = m.index + m[0].indexOf('"') + 1
    blocks.push({
      css: m[1],
      startLine: getLineNumberAt(stripped, innerOffset, 1)
    })
  }

  return blocks
}

function splitTopLevelCommas(value: string): Array<{ text: string; offset: number }> {
  const segments: Array<{ text: string; offset: number }> = []
  let depth = 0
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      segments.push({ text: value.slice(start, i), offset: start })
      start = i + 1
    }
  }
  segments.push({ text: value.slice(start), offset: start })
  return segments
}

function splitTopLevelTokens(segment: string): Array<{ text: string; offset: number }> {
  const tokens: Array<{ text: string; offset: number }> = []
  let depth = 0
  let start = -1
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (ch === '(') {
      if (start === -1) start = i
      depth++
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1)
    } else if (/\s/.test(ch) && depth === 0) {
      if (start !== -1) {
        tokens.push({ text: segment.slice(start, i), offset: start })
        start = -1
      }
    } else if (start === -1) {
      start = i
    }
  }
  if (start !== -1) {
    tokens.push({ text: segment.slice(start), offset: start })
  }
  return tokens
}

function isDurationCssVar(token: string): boolean {
  const m = /^var\(\s*(--[^,\s)]+)/i.exec(token)
  if (!m) return false
  const varName = m[1].toLowerCase()
  if (varName.includes('ease') || varName.includes('delay') || varName.includes('stagger')) return false
  return (
    varName.includes('duration') ||
    varName.startsWith('--motion-liquid-') ||
    /^--motion-profile-(backdrop|panel|text|pill)-(in|out)$/.test(varName)
  )
}

function scanCssBlock(
  block: CssBlock,
  fileName: string,
  allLines: string[],
  exemptLines: Set<number>,
  violations: MotionViolation[]
): void {
  const css = block.css
  let line = block.startLine
  let depth = 0
  const reducedDepthStack: number[] = []
  let headerBuffer = ''
  let declChars: string[] = []
  let declLines: number[] = []

  const flushDecl = () => {
    if (declChars.length === 0) return
    const raw = declChars.join('')
    const colonIdx = raw.indexOf(':')
    if (colonIdx === -1) {
      declChars = []
      declLines = []
      return
    }
    const prop = raw.slice(0, colonIdx).trim().toLowerCase()
    const valRaw = raw.slice(colonIdx + 1)
    const valStartIdx = colonIdx + 1
    const declStartLine = declLines[0] ?? line

    declChars = []
    declLines = []

    if (!prop || prop.startsWith('@') || prop.includes('{')) return
    if (reducedDepthStack.length > 0) return

    const isCustomDurationProp =
      prop.startsWith('--') &&
      (prop.includes('motion') || prop.includes('duration')) &&
      !prop.includes('stagger') &&
      !prop.includes('delay')
    const isExplicitDurationProp = prop === 'transition-duration' || prop === 'animation-duration'
    const isShorthandProp = prop === 'transition' || prop === 'animation'

    if (!isCustomDurationProp && !isExplicitDurationProp && !isShorthandProp) return

    const segments = splitTopLevelCommas(valRaw)
    for (const seg of segments) {
      if (isShorthandProp) {
        const tokens = splitTopLevelTokens(seg.text)
        let durationConsumed = false
        for (const tok of tokens) {
          if (isDurationCssVar(tok.text)) {
            durationConsumed = true
            continue
          }
          const tm = /^(\d+(?:\.\d+)?|\.\d+)(ms|s)$/i.exec(tok.text)
          if (!tm) continue
          if (!durationConsumed) {
            const num = parseFloat(tm[1])
            const unit = tm[2].toLowerCase()
            const ms = unit === 's' ? num * 1000 : num
            const absIdxInVal = valStartIdx + seg.offset + tok.offset
            const hitLine = declLinesSnapshotLine(absIdxInVal, declStartLine)
            if (ms > 0 && ms < 200 && !isLineExempt(exemptLines, hitLine, declStartLine)) {
              violations.push({
                file: fileName,
                line: hitLine,
                source: (allLines[hitLine - 1] ?? '').trim(),
                reason: `CSS ${prop} duration ${tm[0]} (${ms}ms) is below 200ms minimum`
              })
            }
            durationConsumed = true
          } else {
            // Second time token is delay (exempt)
            break
          }
        }
        continue
      }

      const timeRe = /(?<![\w.-])(\d+(?:\.\d+)?|\.\d+)(ms|s)\b/gi
      let tm: RegExpExecArray | null
      while ((tm = timeRe.exec(seg.text)) !== null) {
        const num = parseFloat(tm[1])
        const unit = tm[2].toLowerCase()
        const ms = unit === 's' ? num * 1000 : num
        const absIdxInVal = valStartIdx + seg.offset + tm.index
        const hitLine = declLinesSnapshotLine(absIdxInVal, declStartLine)

        if (ms > 0 && ms < 200 && !isLineExempt(exemptLines, hitLine, declStartLine)) {
          violations.push({
            file: fileName,
            line: hitLine,
            source: (allLines[hitLine - 1] ?? '').trim(),
            reason: `CSS ${prop} duration ${tm[0]} (${ms}ms) is below 200ms minimum`
          })
        }
      }
    }

    function declLinesSnapshotLine(idx: number, fallback: number): number {
      return capturedLines[idx] ?? fallback
    }
  }

  let capturedLines: number[] = []
  const flushDeclWithSnapshot = () => {
    capturedLines = declLines
    flushDecl()
  }

  let i = 0
  while (i < css.length) {
    const ch = css[i]
    const next = css[i + 1]

    // Skip CSS comments
    if (ch === '/' && next === '*') {
      i += 2
      while (i < css.length && !(css[i] === '*' && css[i + 1] === '/')) {
        if (css[i] === '\n') line++
        i++
      }
      i += 2
      continue
    }

    // Skip quoted strings
    if (ch === '"' || ch === "'") {
      const quote = ch
      declChars.push(ch)
      declLines.push(line)
      i++
      while (i < css.length) {
        const sc = css[i]
        declChars.push(sc)
        declLines.push(line)
        if (sc === '\\') {
          i++
          if (i < css.length) {
            declChars.push(css[i])
            declLines.push(line)
            if (css[i] === '\n') line++
          }
          i++
          continue
        }
        if (sc === '\n') line++
        i++
        if (sc === quote) break
      }
      continue
    }

    if (ch === '{') {
      depth++
      if (/^\s*@media\b/i.test(headerBuffer) && /prefers-reduced-motion\s*:\s*reduce/i.test(headerBuffer)) {
        reducedDepthStack.push(depth)
      }
      headerBuffer = ''
      declChars = []
      declLines = []
      i++
      continue
    }

    if (ch === '}') {
      flushDeclWithSnapshot()
      if (reducedDepthStack.length > 0 && reducedDepthStack[reducedDepthStack.length - 1] === depth) {
        reducedDepthStack.pop()
      }
      depth = Math.max(0, depth - 1)
      headerBuffer = ''
      i++
      continue
    }

    if (ch === ';') {
      flushDeclWithSnapshot()
      headerBuffer = ''
      i++
      continue
    }

    headerBuffer += ch
    declChars.push(ch)
    declLines.push(line)
    if (ch === '\n') line++
    i++
  }

  flushDeclWithSnapshot()
}

function maskJsCommentsPreservingLines(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' '
        i++
      }
      continue
    }
    if (ch === '/' && next === '*') {
      out += '  '
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' '
        i++
      }
      if (i < text.length) {
        out += '  '
        i += 2
      }
      continue
    }
    out += ch
    i++
  }
  return out
}

function scanJsDurations(
  text: string,
  fileName: string,
  allLines: string[],
  exemptLines: Set<number>,
  violations: MotionViolation[]
): void {
  const hasMotionImportOrWaapi =
    /from\s+['"]motion-v['"]/.test(text) ||
    /from\s+['"]@\/utils\/motion['"]/.test(text) ||
    /from\s+['"][^'"]*utils\/motion['"]/.test(text) ||
    /\.animate\s*\(/.test(text)
  const hasUseTween = /\buseTween\s*\(/.test(text)

  if (!hasMotionImportOrWaapi && !hasUseTween) return

  const masked = maskJsCommentsPreservingLines(text)

  if (hasMotionImportOrWaapi) {
    const durRe = /\b(visualDuration|duration)\s*:\s*(\d+(?:\.\d+)?|\.\d+)\b/g
    let m: RegExpExecArray | null
    while ((m = durRe.exec(masked)) !== null) {
      const key = m[1]
      const rawNum = parseFloat(m[2])
      const ms = rawNum <= 10 ? rawNum * 1000 : rawNum
      const line = getLineNumberAt(masked, m.index, 1)
      if (ms < 200 && !isLineExempt(exemptLines, line)) {
        violations.push({
          file: fileName,
          line,
          source: (allLines[line - 1] ?? '').trim(),
          reason: `JS ${key}: ${m[2]} (${ms}ms) is below 200ms minimum`
        })
      }
    }
  }

  if (hasUseTween) {
    const tweenRe = /\buseTween\s*\([^,]+,\s*(\d+(?:\.\d+)?|\.\d+)\s*\)/g
    let m: RegExpExecArray | null
    while ((m = tweenRe.exec(masked)) !== null) {
      const ms = parseFloat(m[1])
      const line = getLineNumberAt(masked, m.index, 1)
      if (ms < 200 && !isLineExempt(exemptLines, line)) {
        violations.push({
          file: fileName,
          line,
          source: (allLines[line - 1] ?? '').trim(),
          reason: `useTween duration ${m[1]}ms is below 200ms minimum`
        })
      }
    }
  }
}

export function scanSource(text: string, fileName: string): MotionViolation[] {
  const violations: MotionViolation[] = []
  const allLines = text.split(/\r?\n/)
  const exemptLines = collectExemptLines(text)

  const cssBlocks = extractCssBlocks(text, fileName)
  for (const block of cssBlocks) {
    scanCssBlock(block, fileName, allLines, exemptLines, violations)
  }

  if (fileName.endsWith('.ts') || fileName.endsWith('.js') || fileName.endsWith('.vue')) {
    scanJsDurations(text, fileName, allLines, exemptLines, violations)
  }

  return violations
}
