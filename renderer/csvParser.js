(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MCQCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const OPTION_KEYS = ['A', 'B', 'C', 'D'];

  /**
   * RFC-4180 compliant CSV parser handling quoted fields, escaped quotes,
   * embedded newlines, CRLF/LF/CR line endings, and UTF-8 BOM.
   */
  function parseCSVRows(text) {
    if (!text || typeof text !== 'string') return [];

    // Strip UTF-8 BOM if present
    let input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

    const rows = [];
    let currentRow = [];
    let currentField = '';
    let inQuotes = false;

    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      const next = input[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentField += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentField += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          currentRow.push(currentField);
          currentField = '';
        } else if (ch === '\r' && next === '\n') {
          currentRow.push(currentField);
          rows.push(currentRow);
          currentRow = [];
          currentField = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          currentRow.push(currentField);
          rows.push(currentRow);
          currentRow = [];
          currentField = '';
        } else {
          currentField += ch;
        }
      }
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
    }

    // Remove completely empty trailing/blank rows
    return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
  }

  function normalizeHeader(h) {
    return String(h || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function detectColumns(headers) {
    const norm = headers.map(normalizeHeader);
    const map = {
      question: -1,
      optionA: -1,
      optionB: -1,
      optionC: -1,
      optionD: -1,
      correct: -1
    };

    const matchers = {
      question: [/^question/, /^q$/, /^prompt/, /^stem/, /^question text/],
      optionA: [/^opti?o?n?\s*a$/, /^opt\s*a$/, /^a$/, /^choice\s*a$/, /^ans(wer)?\s*a$/],
      optionB: [/^opti?o?n?\s*b$/, /^opt\s*b$/, /^b$/, /^choice\s*b$/, /^ans(wer)?\s*b$/],
      optionC: [/^opti?o?n?\s*c$/, /^opt\s*c$/, /^c$/, /^choice\s*c$/, /^ans(wer)?\s*c$/],
      optionD: [/^opti?o?n?\s*d$/, /^opt\s*d$/, /^d$/, /^choice\s*d$/, /^ans(wer)?\s*d$/],
      correct: [
        /^correct\s*options?/,
        /^correct\s*answers?/,
        /^correct\s*ans/,
        /^correct$/,
        /^answers?$/,
        /^ans$/,
        /^key$/,
        /^right\s*options?/
      ]
    };

    norm.forEach((col, idx) => {
      for (const [field, patterns] of Object.entries(matchers)) {
        if (map[field] === -1 && patterns.some((re) => re.test(col))) {
          map[field] = idx;
          break;
        }
      }
    });

    // Positional fallback if header row has 6 columns and didn't fully match
    const unmatched = Object.values(map).some((v) => v === -1);
    if (unmatched && headers.length >= 6) {
      if (map.question === -1) map.question = 0;
      if (map.optionA === -1) map.optionA = 1;
      if (map.optionB === -1) map.optionB = 2;
      if (map.optionC === -1) map.optionC = 3;
      if (map.optionD === -1) map.optionD = 4;
      if (map.correct === -1) map.correct = 5;
    }

    return map;
  }

  /**
   * Parse correct option(s) string into sorted unique keys from ['A','B','C','D'].
   * Supports: "A", "b", "A, C", "B;D", "1", "option c", "optin d", or exact option text.
   */
  function parseCorrectOptions(rawCorrect, optionsObj) {
    const raw = String(rawCorrect || '').trim();
    if (!raw) return [];

    // First try exact match against one of the option texts (handles commas inside option text)
    const lowerRaw = raw.toLowerCase();
    for (const key of OPTION_KEYS) {
      const optText = (optionsObj[key] || '').trim().toLowerCase();
      if (optText && optText === lowerRaw) {
        return [key];
      }
    }

    // Split on common delimiters: comma, semicolon, pipe, slash, ampersand
    const tokens = raw
      .split(/[,;|/&]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const found = new Set();

    for (const token of tokens) {
      const normTok = normalizeHeader(token);

      // Single letter A-D
      if (/^[abcd]$/i.test(normTok)) {
        found.add(normTok.toUpperCase());
        continue;
      }

      // Numbers 1-4
      if (/^[1-4]$/.test(normTok)) {
        found.add(OPTION_KEYS[Number(normTok) - 1]);
        continue;
      }

      // "option a", "optin d", "opt b", "choice c", etc.
      const optMatch = normTok.match(/^(?:opti?o?n?|opt|choice|ans(?:wer)?)\s*([abcd1-4])$/);
      if (optMatch) {
        const val = optMatch[1].toUpperCase();
        if (OPTION_KEYS.includes(val)) {
          found.add(val);
        } else {
          found.add(OPTION_KEYS[Number(val) - 1]);
        }
        continue;
      }

      // Exact match against option text for this token
      const tokLower = token.toLowerCase();
      for (const key of OPTION_KEYS) {
        const optText = (optionsObj[key] || '').trim().toLowerCase();
        if (optText && optText === tokLower) {
          found.add(key);
          break;
        }
      }
    }

    // Also handle compact multi-letter like "AB" or "AC" or "A B"
    if (found.size === 0) {
      const compact = raw.replace(/\s+/g, '').toUpperCase();
      if (/^[ABCD]{2,4}$/.test(compact)) {
        for (const ch of compact) found.add(ch);
      } else {
        const spaced = raw.trim().toUpperCase().split(/\s+/);
        if (spaced.length > 1 && spaced.every((t) => /^[ABCD]$/.test(t))) {
          spaced.forEach((ch) => found.add(ch));
        }
      }
    }

    return OPTION_KEYS.filter((k) => found.has(k));
  }

  /**
   * Parse full MCQ CSV content into structured question objects.
   */
  function parseMcqCsv(csvText) {
    const rows = parseCSVRows(csvText);
    if (rows.length === 0) {
      return {
        questions: [],
        headers: [],
        warnings: [],
        errors: ['The CSV file is empty.']
      };
    }

    const headers = rows[0].map((h) => h.trim());
    const colMap = detectColumns(headers);
    const errors = [];
    const warnings = [];

    if (headers.length < 6) {
      errors.push(
        `Expected 6 columns (Question, option a, option b, option c, option d, correct options), but found ${headers.length}.`
      );
      return { questions: [], headers, warnings, errors };
    }

    const questions = [];

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const csvRowNum = r + 1;
      const text = (row[colMap.question] || '').trim();
      const options = {
        A: (row[colMap.optionA] || '').trim(),
        B: (row[colMap.optionB] || '').trim(),
        C: (row[colMap.optionC] || '').trim(),
        D: (row[colMap.optionD] || '').trim()
      };
      const rawCorrect = (row[colMap.correct] || '').trim();

      if (!text) {
        warnings.push(`Row ${csvRowNum}: Skipped because the question text is empty.`);
        continue;
      }

      const correctOptions = parseCorrectOptions(rawCorrect, options);
      if (correctOptions.length === 0) {
        warnings.push(
          `Row ${csvRowNum}: Skipped because correct option "${rawCorrect}" could not be mapped to A, B, C, or D.`
        );
        continue;
      }

      questions.push({
        id: questions.length + 1,
        sourceRow: csvRowNum,
        question: text,
        options,
        correctOptions,
        isMultiSelect: correctOptions.length > 1
      });
    }

    if (questions.length === 0 && errors.length === 0) {
      errors.push('No valid questions were found. Check that your columns and correct options are formatted properly.');
    }

    return {
      questions,
      headers,
      colMap,
      warnings,
      errors
    };
  }

  /**
   * Parse range string like "1-5, 8, 10-12" into a Set of 1-based indices.
   */
  function parseSelectionRange(rangeStr, maxCount) {
    const selected = new Set();
    if (!rangeStr || !rangeStr.trim()) return selected;

    const parts = rangeStr.split(',').map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const rangeMatch = part.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      if (rangeMatch) {
        let start = Number(rangeMatch[1]);
        let end = Number(rangeMatch[2]);
        if (start > end) [start, end] = [end, start];
        for (let i = Math.max(1, start); i <= Math.min(maxCount, end); i++) {
          selected.add(i);
        }
      } else if (/^\d+$/.test(part)) {
        const num = Number(part);
        if (num >= 1 && num <= maxCount) {
          selected.add(num);
        }
      }
    }
    return selected;
  }

  /**
   * Fisher-Yates shuffle returning a new array.
   */
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /**
   * Check whether a user's selected option array exactly matches the correct options.
   */
  function isAnswerCorrect(selectedOptions, correctOptions) {
    if (!selectedOptions || selectedOptions.length === 0) return false;
    const s = Array.from(new Set(selectedOptions)).sort();
    const c = Array.from(new Set(correctOptions)).sort();
    if (s.length !== c.length) return false;
    return s.every((val, i) => val === c[i]);
  }

  /**
   * Round floating point score neatly to avoid 0.30000000000000004 artifacts.
   */
  function roundScore(val) {
    return Math.round(val * 1000) / 1000;
  }

  /**
   * Format a number with max 2 decimal places nicely.
   */
  function formatScore(val) {
    const r = roundScore(val);
    return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  /**
   * Calculate full test results given questions, user answers, and marking scheme.
   * marking: { correctMarks: number, negativeMarks: number (positive magnitude deducted), unansweredMarks: number }
   */
  function evaluateTest(questions, userAnswers, marking, timeSpentMap) {
    const correctMarks = Number(marking.correctMarks) || 0;
    const negativeDeduction = Math.abs(Number(marking.negativeMarks) || 0);
    const unansweredMarks = Number(marking.unansweredMarks) || 0;

    let correctCount = 0;
    let incorrectCount = 0;
    let unansweredCount = 0;
    let totalEarned = 0;
    let totalDeducted = 0;
    let totalUnansweredDelta = 0;

    const details = questions.map((q, idx) => {
      const selected = Array.isArray(userAnswers[idx]) ? userAnswers[idx] : [];
      const answered = selected.length > 0;
      const correct = answered && isAnswerCorrect(selected, q.correctOptions);
      let status = 'unanswered';
      let marksDelta = unansweredMarks;

      if (!answered) {
        unansweredCount++;
        status = 'unanswered';
        marksDelta = unansweredMarks;
        totalUnansweredDelta += unansweredMarks;
      } else if (correct) {
        correctCount++;
        status = 'correct';
        marksDelta = correctMarks;
        totalEarned += correctMarks;
      } else {
        incorrectCount++;
        status = 'incorrect';
        marksDelta = -negativeDeduction;
        totalDeducted += negativeDeduction;
      }

      return {
        index: idx,
        question: q,
        selected: selected.slice().sort(),
        correctOptions: q.correctOptions.slice().sort(),
        status,
        marksDelta: roundScore(marksDelta),
        timeSpentSec: timeSpentMap && timeSpentMap[idx] ? Math.round(timeSpentMap[idx]) : 0
      };
    });

    const rawTotalScore = totalEarned - totalDeducted + totalUnansweredDelta;
    const maxScore = questions.length * correctMarks;
    const attemptedCount = correctCount + incorrectCount;
    const accuracy = attemptedCount > 0 ? (correctCount / attemptedCount) * 100 : 0;
    const percentage = maxScore > 0 ? (rawTotalScore / maxScore) * 100 : 0;

    return {
      totalQuestions: questions.length,
      correctCount,
      incorrectCount,
      unansweredCount,
      attemptedCount,
      totalEarned: roundScore(totalEarned),
      totalDeducted: roundScore(totalDeducted),
      totalUnansweredDelta: roundScore(totalUnansweredDelta),
      score: roundScore(rawTotalScore),
      maxScore: roundScore(maxScore),
      percentage: roundScore(Math.max(0, percentage)),
      rawPercentage: roundScore(percentage),
      accuracy: roundScore(accuracy),
      details
    };
  }

  /**
   * Escape a CSV cell value safely.
   */
  function escapeCsvCell(value) {
    const str = String(value == null ? '' : value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  /**
   * Generate downloadable results CSV string.
   */
  function buildResultsCsv(evaluation) {
    const lines = [
      [
        'No.',
        'Source Row',
        'Question',
        'Option A',
        'Option B',
        'Option C',
        'Option D',
        'Your Answer',
        'Correct Answer',
        'Status',
        'Marks',
        'Time Spent (s)'
      ].join(',')
    ];

    for (const d of evaluation.details) {
      const q = d.question;
      lines.push(
        [
          d.index + 1,
          q.sourceRow,
          escapeCsvCell(q.question),
          escapeCsvCell(q.options.A),
          escapeCsvCell(q.options.B),
          escapeCsvCell(q.options.C),
          escapeCsvCell(q.options.D),
          escapeCsvCell(d.selected.join(', ')),
          escapeCsvCell(d.correctOptions.join(', ')),
          d.status,
          d.marksDelta,
          d.timeSpentSec
        ].join(',')
      );
    }

    lines.push('');
    lines.push(`Total Score,${evaluation.score} / ${evaluation.maxScore}`);
    lines.push(`Percentage,${evaluation.rawPercentage}%`);
    lines.push(`Accuracy,${evaluation.accuracy}%`);
    lines.push(`Correct,${evaluation.correctCount}`);
    lines.push(`Incorrect,${evaluation.incorrectCount}`);
    lines.push(`Unanswered,${evaluation.unansweredCount}`);

    return lines.join('\n');
  }

  return {
    OPTION_KEYS,
    parseCSVRows,
    parseMcqCsv,
    parseCorrectOptions,
    parseSelectionRange,
    shuffleArray,
    isAnswerCorrect,
    evaluateTest,
    roundScore,
    formatScore,
    buildResultsCsv
  };
});
