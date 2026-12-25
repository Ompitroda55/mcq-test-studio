const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  parseMcqCsv,
  parseCorrectOptions,
  parseSelectionRange,
  isAnswerCorrect,
  evaluateTest,
  buildResultsCsv,
  formatScore
} = require('../renderer/csvParser.js');

test('parses bundled sample CSV cleanly with single and multi-select questions', () => {
  const samplePath = path.join(__dirname, '..', 'sample', 'sample_questions.csv');
  const content = fs.readFileSync(samplePath, 'utf-8');
  const result = parseMcqCsv(content);

  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.questions.length, 12);

  // Quoted question with comma
  const gitQ = result.questions.find((q) => q.question.includes('In Git'));
  assert.ok(gitQ);
  assert.deepEqual(gitQ.correctOptions, ['B']);
  assert.equal(gitQ.isMultiSelect, false);

  // Multi-select question
  const primeQ = result.questions.find((q) => q.question.includes('prime numbers'));
  assert.ok(primeQ);
  assert.deepEqual(primeQ.correctOptions, ['A', 'C']);
  assert.equal(primeQ.isMultiSelect, true);
});

test('handles misspelled header "optin d" and UTF-8 BOM and CRLF', () => {
  const csv =
    '\uFEFFQuestion,option a,option b,option c,optin d,correct options\r\n' +
    '"What is 2,000 + 5?",2001,2005,2010,2050,option b\r\n' +
    'Sky color?,Green,Red,Blue,Black,Blue\r\n' +
    'Pick D,One,Two,Three,Four,optin d\r\n';

  const result = parseMcqCsv(csv);
  assert.equal(result.errors.length, 0);
  assert.equal(result.questions.length, 3);
  assert.equal(result.questions[0].question, 'What is 2,000 + 5?');
  assert.deepEqual(result.questions[0].correctOptions, ['B']);
  assert.deepEqual(result.questions[1].correctOptions, ['C']);
  assert.deepEqual(result.questions[2].correctOptions, ['D']);
});

test('parseCorrectOptions supports multiple formats', () => {
  const opts = { A: 'Alpha', B: 'Beta', C: 'Gamma', D: 'Delta' };
  assert.deepEqual(parseCorrectOptions('a', opts), ['A']);
  assert.deepEqual(parseCorrectOptions('B, D', opts), ['B', 'D']);
  assert.deepEqual(parseCorrectOptions('1;3', opts), ['A', 'C']);
  assert.deepEqual(parseCorrectOptions('Gamma', opts), ['C']);
  assert.deepEqual(parseCorrectOptions('AC', opts), ['A', 'C']);
});

test('parseSelectionRange handles single values, ranges, reversed ranges, and bounds', () => {
  const s = parseSelectionRange('1-3, 7, 10-9, 99', 12);
  assert.deepEqual(Array.from(s).sort((a, b) => a - b), [1, 2, 3, 7, 9, 10]);
});

test('evaluateTest computes custom positive, negative, and unanswered marks accurately', () => {
  const questions = [
    { id: 1, sourceRow: 2, question: 'Q1', options: { A: '1', B: '2', C: '3', D: '4' }, correctOptions: ['A'] },
    { id: 2, sourceRow: 3, question: 'Q2', options: { A: '1', B: '2', C: '3', D: '4' }, correctOptions: ['B'] },
    { id: 3, sourceRow: 4, question: 'Q3', options: { A: '1', B: '2', C: '3', D: '4' }, correctOptions: ['A', 'C'] },
    { id: 4, sourceRow: 5, question: 'Q4', options: { A: '1', B: '2', C: '3', D: '4' }, correctOptions: ['D'] }
  ];

  const userAnswers = {
    0: ['A'],       // correct -> +4
    1: ['C'],       // wrong -> -1
    2: ['A', 'C']   // multi correct -> +4
                    // Q4 unanswered -> -0.25
  };

  const ev = evaluateTest(
    questions,
    userAnswers,
    { correctMarks: 4, negativeMarks: 1, unansweredMarks: -0.25 },
    { 0: 10, 1: 15, 2: 20 }
  );

  assert.equal(ev.correctCount, 2);
  assert.equal(ev.incorrectCount, 1);
  assert.equal(ev.unansweredCount, 1);
  assert.equal(ev.totalEarned, 8);
  assert.equal(ev.totalDeducted, 1);
  assert.equal(ev.totalUnansweredDelta, -0.25);
  assert.equal(ev.score, 6.75);
  assert.equal(ev.maxScore, 16);
  assert.equal(formatScore(ev.score), '6.75');

  const csvOut = buildResultsCsv(ev);
  assert.ok(csvOut.includes('Total Score,6.75 / 16'));
});

test('isAnswerCorrect requires exact match for multi-select', () => {
  assert.equal(isAnswerCorrect(['A'], ['A', 'C']), false);
  assert.equal(isAnswerCorrect(['C', 'A'], ['A', 'C']), true);
  assert.equal(isAnswerCorrect([], ['A']), false);
});
