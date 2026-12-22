import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('../content/catalog.json', import.meta.url), 'utf8'));
const exams = JSON.parse(readFileSync(new URL('../content/exams.json', import.meta.url), 'utf8'));
const questions = [
  ...catalog.lessons.flatMap(l => [
    ...(l.question ? [{where: `${l.id}#question`, ...l.question}] : []),
    ...(l.quiz?.questions || []).map(q => ({where: `${l.id}#${q.id}`, ...q})),
  ]),
  ...exams.exams.flatMap(e => e.questions.map(q => ({where: `${e.id}#${q.id}`, ...q}))),
];

// Distractors must be plausible wrong beliefs, not joke/unrelated strawmen.
// These markers come from earlier filler options such as "Только размер
// логотипа" or "Доступность Docker Desktop" as an answer about httptest.
const jokeMarkers = /логотип|цветов диаграммы|любимый язык команды|число строк кода|размер имени поля|язык пользовательского интерфейса|рабочего кресла|менее десяти файлов|Docker Desktop|Подлинность TLS|production-базы|шифрует содержимое|Удалить исходные файлы|Это одно и то же|Такого никогда не бывает|необходимость тестов|Количество серверов приложения|Отдельная строка любого журнала|гарантированно никогда не переполняется|Реплика не хранит данные|всегда вызывает панику/i;

test('quiz distractors are plausible wrong beliefs, not joke options', () => {
  assert.ok(questions.length >= 500);
  for (const q of questions) {
    const distractors = q.options.filter((_, i) => i !== q.answer);
    for (const option of distractors) {
      assert.ok(!jokeMarkers.test(option), `${q.where}: joke distractor "${option}"`);
      assert.notEqual(option.trim(), 'Да, всегда', `${q.where}: lazy absolute distractor`);
    }
  }
});
