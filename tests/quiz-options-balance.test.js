import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('../content/catalog.json', import.meta.url), 'utf8'));
const exams = JSON.parse(readFileSync(new URL('../content/exams.json', import.meta.url), 'utf8'));
const questions = [
  ...catalog.lessons.flatMap(l => (l.quiz?.questions || []).map(q => ({where: l.id, ...q}))),
  ...exams.exams.flatMap(e => e.questions.map(q => ({where: e.id, ...q}))),
];

test('quiz options do not reveal the answer by position or length', () => {
  assert.ok(questions.length >= 300);
  const byPosition = [0, 0, 0];
  let longestCorrect = 0;
  const ratios = [];
  for (const q of questions) {
    assert.equal(new Set(q.options).size, q.options.length, `${q.where}/${q.id}: duplicate options`);
    byPosition[q.answer]++;
    const correctLength = q.options[q.answer].length;
    if (correctLength === Math.max(...q.options.map(o => o.length))) longestCorrect++;
    const distractors = q.options.filter((_, i) => i !== q.answer);
    ratios.push(correctLength / (distractors.reduce((s, o) => s + o.length, 0) / distractors.length));
  }
  for (const count of byPosition) {
    assert.ok(count / questions.length >= 0.25, `correct answer position is skewed: ${byPosition}`);
  }
  assert.ok(longestCorrect / questions.length <= 0.45, `correct answer is usually the longest: ${longestCorrect}/${questions.length}`);
  ratios.sort((a, b) => a - b);
  const medianRatio = ratios[Math.floor(ratios.length / 2)];
  assert.ok(medianRatio <= 1.15, `median correct/distractor length ratio is ${medianRatio.toFixed(2)}`);
});

test('detailed correct answers are not paired with trivial distractors', () => {
  for (const q of questions) {
    const correctLength = q.options[q.answer].length;
    if (correctLength < 35) continue;
    const distractors = q.options.filter((_, i) => i !== q.answer);
    const avg = distractors.reduce((s, o) => s + o.length, 0) / distractors.length;
    assert.ok(correctLength / avg < 1.6, `${q.where}/${q.id}: ratio ${(correctLength / avg).toFixed(2)}`);
  }
});
