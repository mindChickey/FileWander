// Ctrl+P scorer, ported from VS Code 1.85 src/vs/base/common/filters.ts (MIT, Microsoft).
// Default options match Quick Open: a weak first hit is rejected, a full match is boosted.

const maxLen = 128;

const enum CharCode {
  Tab = 9,
  Space = 32,
  DoubleQuote = 34,
  DollarSign = 36,
  SingleQuote = 39,
  OpenParen = 40,
  CloseParen = 41,
  Dash = 45,
  Period = 46,
  Slash = 47,
  Colon = 58,
  LessThan = 60,
  GreaterThan = 62,
  Backslash = 92,
  OpenSquareBracket = 91,
  CloseSquareBracket = 93,
  Underline = 95,
  OpenCurlyBrace = 123,
  CloseCurlyBrace = 125,
}

const enum Arrow {
  Diag = 1,
  Left = 2,
  LeftLeft = 3,
}

interface ScoreOptions {
  firstMatchCanBeWeak: boolean;
  boostFullMatch: boolean;
}

const defaultOptions: ScoreOptions = { firstMatchCanBeWeak: false, boostFullMatch: true };

export interface FuzzyHit {
  score: number;
  positions: number[];
}

type FuzzyScore = [score: number, wordStart: number, ...matches: number[]];

function initTable(): number[][] {
  const table: number[][] = [];
  const row: number[] = [];
  for (let i = 0; i <= maxLen; i++) {
    row[i] = 0;
  }
  for (let i = 0; i <= maxLen; i++) {
    table.push(row.slice(0));
  }
  return table;
}

const minWordMatchPos = initArr(2 * maxLen);
const maxWordMatchPos = initArr(2 * maxLen);
const diag = initTable();
const table = initTable();
const arrows = initTable();

function initArr(length: number): number[] {
  const row: number[] = [];
  for (let i = 0; i <= length; i++) {
    row[i] = 0;
  }
  return row;
}

function isEmojiImprecise(code: number): boolean {
  return (
    (code >= 0x1f300 && code <= 0x1f9ff) ||
    (code >= 0x2600 && code <= 0x26ff) ||
    (code >= 0x2700 && code <= 0x27bf)
  );
}

function isSeparatorAtPos(value: string, index: number): boolean {
  if (index < 0 || index >= value.length) {
    return false;
  }
  switch (value.codePointAt(index)) {
    case CharCode.Underline:
    case CharCode.Dash:
    case CharCode.Period:
    case CharCode.Space:
    case CharCode.Slash:
    case CharCode.Backslash:
    case CharCode.SingleQuote:
    case CharCode.DoubleQuote:
    case CharCode.Colon:
    case CharCode.DollarSign:
    case CharCode.LessThan:
    case CharCode.GreaterThan:
    case CharCode.OpenParen:
    case CharCode.CloseParen:
    case CharCode.OpenSquareBracket:
    case CharCode.CloseSquareBracket:
    case CharCode.OpenCurlyBrace:
    case CharCode.CloseCurlyBrace:
      return true;
    case undefined:
      return false;
    default: {
      const code = value.codePointAt(index);
      return code !== undefined && isEmojiImprecise(code);
    }
  }
}

function isWhitespaceAtPos(value: string, index: number): boolean {
  if (index < 0 || index >= value.length) {
    return false;
  }
  const code = value.charCodeAt(index);
  return code === CharCode.Space || code === CharCode.Tab;
}

function isUpperCaseAtPos(pos: number, word: string, wordLow: string): boolean {
  return word[pos] !== wordLow[pos];
}

function isPatternInWord(
  patternLow: string,
  patternPos: number,
  patternLen: number,
  wordLow: string,
  wordPos: number,
  wordLen: number,
  fillMinWordPosArr: boolean,
): boolean {
  while (patternPos < patternLen && wordPos < wordLen) {
    if (patternLow[patternPos] === wordLow[wordPos]) {
      if (fillMinWordPosArr) {
        minWordMatchPos[patternPos] = wordPos;
      }
      patternPos += 1;
    }
    wordPos += 1;
  }
  return patternPos === patternLen;
}

function fillInMaxWordMatchPos(
  patternLen: number,
  wordLen: number,
  patternStart: number,
  wordStart: number,
  patternLow: string,
  wordLow: string,
): void {
  let patternPos = patternLen - 1;
  let wordPos = wordLen - 1;
  while (patternPos >= patternStart && wordPos >= wordStart) {
    if (patternLow[patternPos] === wordLow[wordPos]) {
      maxWordMatchPos[patternPos] = wordPos;
      patternPos--;
    }
    wordPos--;
  }
}

function doScore(
  pattern: string,
  patternLow: string,
  patternPos: number,
  patternStart: number,
  word: string,
  wordLow: string,
  wordPos: number,
  wordLen: number,
  wordStart: number,
  newMatchStart: boolean,
  outFirstMatchStrong: boolean[],
): number {
  if (patternLow[patternPos] !== wordLow[wordPos]) {
    return Number.MIN_SAFE_INTEGER;
  }

  let score = 1;
  let isGapLocation = false;
  if (wordPos === patternPos - patternStart) {
    score = pattern[patternPos] === word[wordPos] ? 7 : 5;
  } else if (isUpperCaseAtPos(wordPos, word, wordLow) && (wordPos === 0 || !isUpperCaseAtPos(wordPos - 1, word, wordLow))) {
    score = pattern[patternPos] === word[wordPos] ? 7 : 5;
    isGapLocation = true;
  } else if (isSeparatorAtPos(wordLow, wordPos) && (wordPos === 0 || !isSeparatorAtPos(wordLow, wordPos - 1))) {
    score = 5;
  } else if (isSeparatorAtPos(wordLow, wordPos - 1) || isWhitespaceAtPos(wordLow, wordPos - 1)) {
    score = 5;
    isGapLocation = true;
  }

  if (score > 1 && patternPos === patternStart) {
    outFirstMatchStrong[0] = true;
  }

  if (!isGapLocation) {
    isGapLocation =
      isUpperCaseAtPos(wordPos, word, wordLow) ||
      isSeparatorAtPos(wordLow, wordPos - 1) ||
      isWhitespaceAtPos(wordLow, wordPos - 1);
  }

  if (patternPos === patternStart) {
    if (wordPos > wordStart) {
      score -= isGapLocation ? 3 : 5;
    }
  } else if (newMatchStart) {
    score += isGapLocation ? 2 : 0;
  } else {
    score += isGapLocation ? 0 : 1;
  }

  if (wordPos + 1 === wordLen) {
    score -= isGapLocation ? 3 : 5;
  }

  return score;
}

function fuzzyScore(
  pattern: string,
  patternLow: string,
  patternStart: number,
  word: string,
  wordLow: string,
  wordStart: number,
  options: ScoreOptions = defaultOptions,
): FuzzyScore | undefined {
  const patternLen = pattern.length > maxLen ? maxLen : pattern.length;
  const wordLen = word.length > maxLen ? maxLen : word.length;

  if (patternStart >= patternLen || wordStart >= wordLen || patternLen - patternStart > wordLen - wordStart) {
    return undefined;
  }

  if (!isPatternInWord(patternLow, patternStart, patternLen, wordLow, wordStart, wordLen, true)) {
    return undefined;
  }

  fillInMaxWordMatchPos(patternLen, wordLen, patternStart, wordStart, patternLow, wordLow);

  let row = 1;
  let column = 1;
  let patternPos = patternStart;
  let wordPos = wordStart;
  const hasStrongFirstMatch = [false];

  for (row = 1, patternPos = patternStart; patternPos < patternLen; row++, patternPos++) {
    const minPos = minWordMatchPos[patternPos];
    const maxPos = maxWordMatchPos[patternPos];
    const nextMaxPos = patternPos + 1 < patternLen ? maxWordMatchPos[patternPos + 1] : wordLen;

    for (column = minPos - wordStart + 1, wordPos = minPos; wordPos < nextMaxPos; column++, wordPos++) {
      let score = Number.MIN_SAFE_INTEGER;
      let canComeDiag = false;

      if (wordPos <= maxPos) {
        score = doScore(
          pattern,
          patternLow,
          patternPos,
          patternStart,
          word,
          wordLow,
          wordPos,
          wordLen,
          wordStart,
          diag[row - 1][column - 1] === 0,
          hasStrongFirstMatch,
        );
      }

      let diagScore = 0;
      if (score !== Number.MAX_SAFE_INTEGER) {
        canComeDiag = true;
        diagScore = score + table[row - 1][column - 1];
      }

      const canComeLeft = wordPos > minPos;
      const leftScore = canComeLeft ? table[row][column - 1] + (diag[row][column - 1] > 0 ? -5 : 0) : 0;

      const canComeLeftLeft = wordPos > minPos + 1 && diag[row][column - 1] > 0;
      const leftLeftScore = canComeLeftLeft ? table[row][column - 2] + (diag[row][column - 2] > 0 ? -5 : 0) : 0;

      if (canComeLeftLeft && (!canComeLeft || leftLeftScore >= leftScore) && (!canComeDiag || leftLeftScore >= diagScore)) {
        table[row][column] = leftLeftScore;
        arrows[row][column] = Arrow.LeftLeft;
        diag[row][column] = 0;
      } else if (canComeLeft && (!canComeDiag || leftScore >= diagScore)) {
        table[row][column] = leftScore;
        arrows[row][column] = Arrow.Left;
        diag[row][column] = 0;
      } else if (canComeDiag) {
        table[row][column] = diagScore;
        arrows[row][column] = Arrow.Diag;
        diag[row][column] = diag[row - 1][column - 1] + 1;
      } else {
        throw new Error('not possible');
      }
    }
  }

  if (!hasStrongFirstMatch[0] && !options.firstMatchCanBeWeak) {
    return undefined;
  }

  row--;
  column--;

  const result: FuzzyScore = [table[row][column], wordStart];
  let backwardsDiagLength = 0;
  let maxMatchColumn = 0;

  while (row >= 1) {
    let diagColumn = column;
    do {
      const arrow = arrows[row][diagColumn];
      if (arrow === Arrow.LeftLeft) {
        diagColumn = diagColumn - 2;
      } else if (arrow === Arrow.Left) {
        diagColumn = diagColumn - 1;
      } else {
        break;
      }
    } while (diagColumn >= 1);

    if (
      backwardsDiagLength > 1 &&
      patternLow[patternStart + row - 1] === wordLow[wordStart + column - 1] &&
      !isUpperCaseAtPos(diagColumn + wordStart - 1, word, wordLow) &&
      backwardsDiagLength + 1 > diag[row][diagColumn]
    ) {
      diagColumn = column;
    }

    if (diagColumn === column) {
      backwardsDiagLength++;
    } else {
      backwardsDiagLength = 1;
    }

    if (!maxMatchColumn) {
      maxMatchColumn = diagColumn;
    }

    row--;
    column = diagColumn - 1;
    result.push(column);
  }

  if (wordLen === patternLen && options.boostFullMatch) {
    result[0] += 2;
  }

  const skippedCharsCount = maxMatchColumn - patternLen;
  result[0] -= skippedCharsCount;
  return result;
}

export function fuzzyMatch(pattern: string, word: string): FuzzyHit | undefined {
  if (!pattern || !word) {
    return undefined;
  }
  const patternLow = pattern.toLowerCase();
  const wordLow = word.toLowerCase();
  if (patternLow.length !== pattern.length || wordLow.length !== word.length) {
    return undefined;
  }
  const score = fuzzyScore(pattern, patternLow, 0, word, wordLow, 0);
  if (!score) {
    return undefined;
  }
  const positions: number[] = [];
  const wordStart = score[1];
  for (let i = score.length - 1; i > 1; i--) {
    positions.push(score[i] + wordStart);
  }
  return { score: score[0], positions };
}

export function rankNames(names: readonly string[], pattern: string): { index: number; positions: number[] }[] {
  const ranked: { index: number; positions: number[]; score: number }[] = [];
  for (let index = 0; index < names.length; index++) {
    const hit = fuzzyMatch(pattern, names[index]);
    if (!hit) {
      continue;
    }
    ranked.push({ index, positions: hit.positions, score: hit.score });
  }
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.map(({ index, positions }) => ({ index, positions }));
}
