import { type DocumentSourceType, normalizeText } from "./context-vault-shared.js";

const CHUNK_TARGET_TOKENS = 650;
const CHUNK_OVERLAP_TOKENS = 90;
const CHUNK_MAX_CHARS = 6_000;
const CHUNK_CHAR_OVERLAP = 600;
const SEMANTIC_CHUNK_MIN_CHARS = 350;
const SEMANTIC_CHUNK_SOFT_CHARS = 2_200;
const SEMANTIC_CHUNK_HARD_CHARS = 4_500;

interface ParsedBlock {
  text: string;
  sectionPath: string;
  pageNumber?: number;
  startOffset: number;
  endOffset: number;
}

function decodeHtmlEntities(content: string): string {
  return content
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)));
}

function stripHtml(content: string): string {
  return decodeHtmlEntities(content)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\b(class|aria-label|data-[a-z-]+|href|src|id)="[^"]*"/gi, " ")
    .replace(/\bd="[^"]*"/gi, " ")
    .replace(/\/_next\/static\/\S+/g, " ")
    .replace(/\/mintlify-assets\/\S+/g, " ");
}

function isTableSeparator(line: string) {
  return /^\s*\|?[\s:-]+\|[\s|:-]+\|?\s*$/.test(line);
}

function isTableRow(line: string) {
  return line.includes("|") && line.trim().split("|").length >= 3;
}

function splitTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean);
}

function tableRowsToBlocks(
  rows: string[],
  sectionPath: string,
  startOffset: number,
  endOffset: number,
): ParsedBlock[] {
  if (rows.length < 2 || !isTableSeparator(rows[1])) {
    return [{ text: rows.join("\n"), sectionPath, startOffset, endOffset }];
  }

  const headers = splitTableRow(rows[0]);
  const dataRows = rows.slice(2).filter(isTableRow);
  if (headers.length === 0 || dataRows.length === 0) {
    return [{ text: rows.join("\n"), sectionPath, startOffset, endOffset }];
  }

  return dataRows.map((row, index) => {
    const cells = splitTableRow(row);
    const labeledCells = headers.map((header, cellIndex) => {
      const value = cells[cellIndex] ?? "";
      return `${header}: ${value}`;
    });
    return {
      text: labeledCells.join("\n"),
      sectionPath: `${sectionPath} > Table row ${index + 1}`,
      startOffset,
      endOffset,
    };
  });
}

export function parseBlocks(
  content: string,
  sourceType: DocumentSourceType,
): ParsedBlock[] {
  const text = normalizeText(
    sourceType === "html" || sourceType === "url"
      ? stripHtml(content)
      : content,
  );

  if (sourceType === "pdf" && text.includes("\f")) {
    let offset = 0;
    return text.split("\f").flatMap((page, index) => {
      const pageText = page.trim();
      const block = pageText
        ? [
            {
              text: pageText,
              sectionPath: `Page ${index + 1}`,
              pageNumber: index + 1,
              startOffset: offset,
              endOffset: offset + page.length,
            },
          ]
        : [];
      offset += page.length + 1;
      return block;
    });
  }

  const lines = text.split("\n");
  const blocks: ParsedBlock[] = [];
  const headerStack: string[] = [];
  let buffer: string[] = [];
  let startOffset = 0;
  let cursor = 0;
  let inFence = false;

  function currentSectionPath() {
    return headerStack.length ? headerStack.join(" > ") : "Document";
  }

  function flush(endOffset: number) {
    const blockText = buffer.join("\n").trim();
    if (blockText) {
      blocks.push({
        text: blockText,
        sectionPath: currentSectionPath(),
        startOffset,
        endOffset,
      });
    }
    buffer = [];
  }

  function flushTable(endOffset: number) {
    if (buffer.length === 0) return;
    blocks.push(
      ...tableRowsToBlocks(
        buffer,
        currentSectionPath(),
        startOffset,
        endOffset,
      ),
    );
    buffer = [];
  }

  for (const line of lines) {
    const trimmed = line.trim();
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    const isFence = trimmed.startsWith("```") || trimmed.startsWith("~~~");
    const isListLine = /^([-*+]|\d+\.)\s+/.test(trimmed);
    const bufferingTable = buffer.length > 0 && buffer.every(isTableRow);

    if (isFence) {
      if (buffer.length === 0) startOffset = cursor;
      buffer.push(line);
      inFence = !inFence;
    } else if (!inFence && heading) {
      flush(cursor);
      const level = heading[1].length;
      headerStack.splice(level - 1);
      headerStack[level - 1] = heading[2].trim();
      startOffset = cursor + line.length + 1;
    } else if (!inFence && isTableRow(line)) {
      if (bufferingTable || buffer.length === 0) {
        if (buffer.length === 0) startOffset = cursor;
        buffer.push(line);
      } else {
        flush(cursor);
        startOffset = cursor;
        buffer.push(line);
      }
    } else if (!inFence && bufferingTable) {
      flushTable(cursor);
      if (trimmed) {
        startOffset = cursor;
        buffer.push(line);
      }
    } else if (!inFence && trimmed === "") {
      flush(cursor);
      startOffset = cursor + line.length + 1;
    } else if (
      !inFence &&
      !isListLine &&
      buffer.some((entry) => /^([-*+]|\d+\.)\s+/.test(entry.trim()))
    ) {
      flush(cursor);
      startOffset = cursor;
      buffer.push(line);
    } else {
      if (buffer.length === 0) startOffset = cursor;
      buffer.push(line);
    }
    cursor += line.length + 1;
  }

  if (buffer.length > 0 && buffer.every(isTableRow)) {
    flushTable(text.length);
  } else {
    flush(text.length);
  }
  return blocks.length
    ? blocks
    : [
        {
          text,
          sectionPath: "Document",
          startOffset: 0,
          endOffset: text.length,
        },
      ];
}

function isIgnorableBlock(text: string) {
  const trimmed = text.trim();
  return /^[-*_]{3,}$/.test(trimmed) || /^notes:\s*$/i.test(trimmed);
}

function normalizeMergeSection(sectionPath: string) {
  return sectionPath.replace(/\s+>\s+Table row \d+$/i, "");
}

function startsQuestionBlock(text: string) {
  return /^Q\d+\s*[.—:-]/i.test(text.trim());
}

function containsQuestionBlock(text: string) {
  return /(^|\n\n)Q\d+\s*[.—:-]/i.test(text.trim());
}

function isContinuationBlock(text: string) {
  return /^(listen for|notes):/i.test(text.trim());
}

export function mergeSemanticBlocks(blocks: ParsedBlock[]): ParsedBlock[] {
  const merged: ParsedBlock[] = [];
  let current: ParsedBlock | null = null;

  function flush() {
    if (current) {
      merged.push(current);
      current = null;
    }
  }

  for (const block of blocks) {
    const text = normalizeText(block.text);
    if (!text || isIgnorableBlock(text)) continue;

    const candidate: ParsedBlock = {
      ...block,
      text,
      sectionPath: normalizeMergeSection(block.sectionPath),
    };

    if (!current) {
      current = candidate;
      continue;
    }

    const sameSection =
      current.sectionPath === candidate.sectionPath &&
      current.pageNumber === candidate.pageNumber;
    const nextLength = current.text.length + candidate.text.length + 2;
    const shouldStartNewQuestion =
      startsQuestionBlock(candidate.text) &&
      (containsQuestionBlock(current.text) ||
        current.text.length >= SEMANTIC_CHUNK_MIN_CHARS);
    const shouldFlush =
      !sameSection ||
      nextLength > SEMANTIC_CHUNK_HARD_CHARS ||
      shouldStartNewQuestion ||
      (current.text.length >= SEMANTIC_CHUNK_SOFT_CHARS &&
        !isContinuationBlock(candidate.text));

    if (shouldFlush) {
      flush();
      current = candidate;
      continue;
    }

    current = {
      ...current,
      text: `${current.text}\n\n${candidate.text}`,
      endOffset: candidate.endOffset,
    };
  }

  flush();
  return merged.length ? merged : blocks;
}

export function chunkBlock(block: ParsedBlock) {
  const words = block.text.split(/\s+/).filter(Boolean);
  const targetWords = Math.floor(CHUNK_TARGET_TOKENS / 1.25);
  const overlapWords = Math.floor(CHUNK_OVERLAP_TOKENS / 1.25);
  const chunks: Array<Omit<ParsedBlock, "endOffset"> & { endOffset: number }> =
    [];

  function pushBoundedChunk(text: string) {
    if (text.length <= CHUNK_MAX_CHARS) {
      chunks.push({
        ...block,
        text,
        startOffset: block.startOffset,
        endOffset: block.endOffset,
      });
      return;
    }

    for (
      let start = 0;
      start < text.length;
      start += CHUNK_MAX_CHARS - CHUNK_CHAR_OVERLAP
    ) {
      const slice = text.slice(start, start + CHUNK_MAX_CHARS).trim();
      if (!slice) continue;
      chunks.push({
        ...block,
        text: slice,
        startOffset: block.startOffset,
        endOffset: block.endOffset,
      });
      if (start + CHUNK_MAX_CHARS >= text.length) break;
    }
  }

  for (
    let start = 0;
    start < words.length;
    start += targetWords - overlapWords
  ) {
    const selected = words.slice(start, start + targetWords);
    if (selected.length === 0) break;
    pushBoundedChunk(selected.join(" "));
    if (start + targetWords >= words.length) break;
  }

  return chunks;
}

export function buildContextualContent(title: string, chunk: ParsedBlock): string {
  return [
    `Document: ${title}`,
    `Section: ${chunk.sectionPath}`,
    chunk.pageNumber ? `Page: ${chunk.pageNumber}` : undefined,
    "",
    chunk.text,
  ]
    .filter((value) => value !== undefined)
    .join("\n");
}
