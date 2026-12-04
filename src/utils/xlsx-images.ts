import JSZip from 'jszip';
import * as XLSX from 'xlsx';

export interface ExtractedXlsxImages {
  /** Keyed by `${row0}:${col0}` (0-indexed row & col) -> data:image/... URL */
  byCell: Map<string, string>;
  /** Keyed by DISPIMG ID -> data:image/... URL */
  byDispImgId: Map<string, string>;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function normalizeZipPath(baseFileDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/').trim();
  if (cleanTarget.startsWith('/')) {
    return cleanTarget.slice(1);
  }
  const parts = (baseFileDir ? baseFileDir.split('/') : []).filter(Boolean);
  for (const seg of cleanTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function getDirName(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(0, idx) : '';
}

function getRelsPathForXml(xmlPath: string): string {
  const idx = xmlPath.lastIndexOf('/');
  if (idx < 0) return `_rels/${xmlPath}.rels`;
  const dir = xmlPath.slice(0, idx);
  const file = xmlPath.slice(idx + 1);
  return `${dir}/_rels/${file}.rels`;
}

function parseAttributes(tagStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tagStr)) !== null) {
    attrs[m[1]] = m[2];
  }
  return attrs;
}

function parseRelationships(relsXml: string): Map<string, { type: string; target: string }> {
  const map = new Map<string, { type: string; target: string }>();
  const relRe = /<Relationship\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = relRe.exec(relsXml)) !== null) {
    const attrs = parseAttributes(m[1]);
    if (attrs.Id && attrs.Target) {
      map.set(attrs.Id, {
        type: attrs.Type || '',
        target: attrs.Target,
      });
    }
  }
  return map;
}

function colLettersToZeroIndex(letters: string): number {
  let col = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    col = col * 26 + (upper.charCodeAt(i) - 64);
  }
  return col - 1;
}

async function readZipImageAsDataUrl(zip: JSZip, zipPath: string): Promise<string | null> {
  const entry = zip.file(zipPath);
  if (!entry) return null;
  const ext = zipPath.split('.').pop()?.toLowerCase() || '';
  const mime = MIME_BY_EXT[ext];
  if (!mime) return null;
  const bytes = await entry.async('uint8array');
  return `data:${mime};base64,${uint8ToBase64(bytes)}`;
}

async function resolveFirstSheetPath(zip: JSZip): Promise<string> {
  const wbFile = zip.file('xl/workbook.xml');
  const wbRelsFile = zip.file('xl/_rels/workbook.xml.rels');
  if (wbFile && wbRelsFile) {
    const wbXml = await wbFile.async('string');
    const relsMap = parseRelationships(await wbRelsFile.async('string'));
    const sheetMatch = /<sheet\b([^>]*)\/?>/i.exec(wbXml);
    if (sheetMatch) {
      const attrs = parseAttributes(sheetMatch[1]);
      const rId = attrs['r:id'] || attrs['id'];
      const rel = rId ? relsMap.get(rId) : undefined;
      if (rel) {
        return normalizeZipPath('xl', rel.target);
      }
    }
  }
  return 'xl/worksheets/sheet1.xml';
}

export async function extractEmbeddedXlsxImages(
  buffer: ArrayBuffer | Uint8Array
): Promise<ExtractedXlsxImages> {
  const byCell = new Map<string, string>();
  const byDispImgId = new Map<string, string>();

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return { byCell, byDispImgId };
  }

  const sheetPath = await resolveFirstSheetPath(zip);
  const sheetXmlFile = zip.file(sheetPath);
  const sheetXml = sheetXmlFile ? await sheetXmlFile.async('string') : '';

  // 1. Classic Excel / LibreOffice Drawing Anchors (xl/drawings/drawing*.xml)
  const sheetRelsFile = zip.file(getRelsPathForXml(sheetPath));
  if (sheetRelsFile) {
    const sheetDir = getDirName(sheetPath);
    const sheetRels = parseRelationships(await sheetRelsFile.async('string'));
    for (const rel of sheetRels.values()) {
      if (!rel.type.toLowerCase().includes('drawing') && !rel.target.toLowerCase().includes('drawing')) {
        continue;
      }
      const drawingPath = normalizeZipPath(sheetDir, rel.target);
      const drawingFile = zip.file(drawingPath);
      const drawingRelsFile = zip.file(getRelsPathForXml(drawingPath));
      if (!drawingFile || !drawingRelsFile) continue;

      const drawingXml = await drawingFile.async('string');
      const drawingDir = getDirName(drawingPath);
      const drawingRels = parseRelationships(await drawingRelsFile.async('string'));

      const anchorRe =
        /<(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/(?:xdr:)?(?:twoCellAnchor|oneCellAnchor)>/gi;
      let am: RegExpExecArray | null;
      while ((am = anchorRe.exec(drawingXml)) !== null) {
        const block = am[1];
        const fromMatch = /<(?:xdr:)?from\b[^>]*>([\s\S]*?)<\/(?:xdr:)?from>/i.exec(block);
        if (!fromMatch) continue;
        const colMatch = /<(?:xdr:)?col\b[^>]*>(\d+)<\/(?:xdr:)?col>/i.exec(fromMatch[1]);
        const rowMatch = /<(?:xdr:)?row\b[^>]*>(\d+)<\/(?:xdr:)?row>/i.exec(fromMatch[1]);
        const blipMatch = /<(?:a:)?blip\b([^>]*)\/?>/i.exec(block);
        if (!colMatch || !rowMatch || !blipMatch) continue;

        const blipAttrs = parseAttributes(blipMatch[1]);
        const embedId = blipAttrs['r:embed'] || blipAttrs['embed'];
        if (!embedId) continue;
        const mediaRel = drawingRels.get(embedId);
        if (!mediaRel) continue;

        const mediaPath = normalizeZipPath(drawingDir, mediaRel.target);
        const dataUrl = await readZipImageAsDataUrl(zip, mediaPath);
        if (dataUrl) {
          const key = `${Number(rowMatch[1])}:${Number(colMatch[1])}`;
          if (!byCell.has(key)) {
            byCell.set(key, dataUrl);
          }
        }
      }
    }
  }

  // 2. Excel 365 / Google Sheets "Place in Cell" (vm + metadata.xml + richData)
  const metadataFile = zip.file('xl/metadata.xml');
  const richValFile = zip.file('xl/richData/rdrichvalue.xml');
  const richRelFile = zip.file('xl/richData/richValueRel.xml');
  const richRelsFile = zip.file('xl/richData/_rels/richValueRel.xml.rels');

  if (sheetXml && metadataFile && richValFile && richRelFile && richRelsFile) {
    const metadataXml = await metadataFile.async('string');
    const richValXml = await richValFile.async('string');
    const richRelXml = await richRelFile.async('string');
    const richRels = parseRelationships(await richRelsFile.async('string'));

    // Build rel index (0-based) -> rId -> media path
    const relRIds: string[] = [];
    const relTagRe = /<rel\b([^>]*)\/?>/gi;
    let rm: RegExpExecArray | null;
    while ((rm = relTagRe.exec(richRelXml)) !== null) {
      const attrs = parseAttributes(rm[1]);
      if (attrs['r:id'] || attrs['id']) {
        relRIds.push(attrs['r:id'] || attrs['id']);
      }
    }

    // Build <rv> index (0-based) -> rel index
    const rvToRelIdx: number[] = [];
    const rvRe = /<rv\b[^>]*>([\s\S]*?)<\/rv>/gi;
    let rvm: RegExpExecArray | null;
    while ((rvm = rvRe.exec(richValXml)) !== null) {
      const firstVal = /<v\b[^>]*>(\d+)<\/v>/i.exec(rvm[1]);
      rvToRelIdx.push(firstVal ? Number(firstVal[1]) : -1);
    }

    // Build vm (1-based) -> rv index from <valueMetadata>
    const valueMetadataMatch = /<valueMetadata\b[^>]*>([\s\S]*?)<\/valueMetadata>/i.exec(
      metadataXml
    );
    if (valueMetadataMatch) {
      const vmToRvIdx: number[] = [];
      const bkRe = /<bk\b[^>]*>([\s\S]*?)<\/bk>/gi;
      let bkm: RegExpExecArray | null;
      while ((bkm = bkRe.exec(valueMetadataMatch[1])) !== null) {
        const rcMatch = /<rc\b([^>]*)\/?>/i.exec(bkm[1]);
        if (rcMatch) {
          const attrs = parseAttributes(rcMatch[1]);
          vmToRvIdx.push(attrs.v !== undefined ? Number(attrs.v) : -1);
        } else {
          vmToRvIdx.push(-1);
        }
      }

      // Scan sheet cells with vm="..."
      const cellVmRe = /<c\b([^>]*\bvm="\d+"[^>]*)>/gi;
      let cm: RegExpExecArray | null;
      while ((cm = cellVmRe.exec(sheetXml)) !== null) {
        const attrs = parseAttributes(cm[1]);
        const ref = attrs.r;
        const vm = Number(attrs.vm);
        if (!ref || !Number.isFinite(vm) || vm < 1) continue;

        const refMatch = /^([A-Z]+)(\d+)$/i.exec(ref);
        if (!refMatch) continue;

        const rvIdx = vmToRvIdx[vm - 1];
        const relIdx = rvIdx !== undefined && rvIdx >= 0 ? rvToRelIdx[rvIdx] : -1;
        const rId = relIdx !== undefined && relIdx >= 0 ? relRIds[relIdx] : '';
        const mediaRel = rId ? richRels.get(rId) : undefined;
        if (!mediaRel) continue;

        const mediaPath = normalizeZipPath('xl/richData', mediaRel.target);
        const dataUrl = await readZipImageAsDataUrl(zip, mediaPath);
        if (dataUrl) {
          const row0 = Number(refMatch[2]) - 1;
          const col0 = colLettersToZeroIndex(refMatch[1]);
          const key = `${row0}:${col0}`;
          if (!byCell.has(key)) {
            byCell.set(key, dataUrl);
          }
        }
      }
    }
  }

  // 3. WPS / Excel DISPIMG cell images (xl/cellimages.xml)
  const cellImagesFile = zip.file('xl/cellimages.xml');
  const cellImagesRelsFile = zip.file('xl/_rels/cellimages.xml.rels');
  if (cellImagesFile && cellImagesRelsFile) {
    const cellImagesXml = await cellImagesFile.async('string');
    const cellImagesRels = parseRelationships(await cellImagesRelsFile.async('string'));

    const itemRe = /<(?:etc:)?cellImage\b[^>]*>([\s\S]*?)<\/(?:etc:)?cellImage>/gi;
    let im: RegExpExecArray | null;
    while ((im = itemRe.exec(cellImagesXml)) !== null) {
      const block = im[1];
      const nvMatch = /<(?:xdr:)?cNvPr\b([^>]*)\/?>/i.exec(block);
      const blipMatch = /<(?:a:)?blip\b([^>]*)\/?>/i.exec(block);
      if (!nvMatch || !blipMatch) continue;

      const nvAttrs = parseAttributes(nvMatch[1]);
      const blipAttrs = parseAttributes(blipMatch[1]);
      const imgId = nvAttrs.name;
      const embedId = blipAttrs['r:embed'] || blipAttrs['embed'];
      if (!imgId || !embedId) continue;

      const mediaRel = cellImagesRels.get(embedId);
      if (!mediaRel) continue;
      const mediaPath = normalizeZipPath('xl', mediaRel.target);
      const dataUrl = await readZipImageAsDataUrl(zip, mediaPath);
      if (dataUrl) {
        byDispImgId.set(imgId, dataUrl);
      }
    }
  }

  return { byCell, byDispImgId };
}

const IMAGE_COLUMN_HEADER_RE = /(?:gambar|image|img)/i;

export async function buildQuestionRowsWithImages(
  buffer: ArrayBuffer | Uint8Array
): Promise<Record<string, unknown>[]> {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) return [];

  const { byCell, byDispImgId } = await extractEmbeddedXlsxImages(buffer);

  const baseRange = sheet['!ref']
    ? XLSX.utils.decode_range(sheet['!ref'])
    : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };

  let maxRow = baseRange.e.r;
  let maxCol = baseRange.e.c;
  for (const key of byCell.keys()) {
    const [rStr, cStr] = key.split(':');
    const r = Number(rStr);
    const c = Number(cStr);
    if (Number.isFinite(r) && r > maxRow) maxRow = r;
    if (Number.isFinite(c) && c > maxCol) maxCol = c;
  }

  const headerRow = baseRange.s.r;
  const headers = new Map<number, string>();
  for (let c = baseRange.s.c; c <= maxCol; c++) {
    const addr = XLSX.utils.encode_cell({ r: headerRow, c });
    const cell = sheet[addr];
    const headerText = cell ? String(cell.w ?? cell.v ?? '').trim() : '';
    if (headerText) {
      headers.set(c, headerText);
    }
  }

  const rows: Record<string, unknown>[] = [];
  for (let r = headerRow + 1; r <= maxRow; r++) {
    const rowObj: Record<string, unknown> = {};
    let hasContent = false;

    for (const [c, header] of headers.entries()) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr];
      const formula = cell?.f ? String(cell.f) : '';
      let textVal = cell ? String(cell.v ?? cell.w ?? '').trim() : '';

      // Resolve DISPIMG(...) in cell formula or text value
      let dispImage: string | undefined;
      const dispMatch = /(?:_xlfn\.)?DISPIMG\(\s*"([^"]+)"/i.exec(formula || textVal);
      if (dispMatch && byDispImgId.has(dispMatch[1])) {
        dispImage = byDispImgId.get(dispMatch[1]);
        textVal = '';
      }

      const cellImage = byCell.get(`${r}:${c}`) || dispImage;

      if (cellImage) {
        hasContent = true;
        if (IMAGE_COLUMN_HEADER_RE.test(header)) {
          rowObj[header] = textVal || cellImage;
        } else {
          // Image was placed directly inside Pertanyaan or Opsi A-D cell
          rowObj[header] = textVal;
          rowObj[`__embedded_img_${header.toLowerCase()}`] = cellImage;
        }
      } else {
        if (textVal) hasContent = true;
        rowObj[header] = textVal;
      }
    }

    if (hasContent) {
      rows.push(rowObj);
    }
  }

  return rows;
}
