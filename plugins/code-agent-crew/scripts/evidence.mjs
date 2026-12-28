import { hash } from './run-store.mjs';
import { observeTests } from './regression.mjs';
import { goSample } from './measurements.mjs';

// Only retain fixed labels and outcomes. Commands, console output and the
// proposed answer may contain customer data.
export function checkKinds(command) {
  const kinds = new Set();
  const parts = String(command || '').split(/&&|\|\||[;\n|]/);
  for (let part of parts) {
    part = part.trim().replace(/^(?:(?:\w+=\S+|env)\s+)*/, '');
    if (/^helm\s+(?:lint|template)\b/i.test(part)) kinds.add('chart');
    if (/^(?:node\s+--test|go\s+test|pytest|python3?\s+-m\s+(?:pytest|unittest)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test|(?:cargo|dotnet|\.?\/?mvnw?|\.?\/?gradlew?)\s+test|(?:make|task)\s+[\w-]*test)\b/i.test(part)) kinds.add('test');
    if (/^(?:go\s+build|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build|(?:cargo|dotnet|\.?\/?gradlew?)\s+build|(?:make|task)\s+[\w-]*build)\b/i.test(part)) kinds.add('build');
    if (/^go\s+vet\b/i.test(part)) kinds.add('vet');
    if (/^(?:golangci-lint|eslint|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?lint|cargo\s+clippy|(?:make|task)\s+[\w-]*lint)\b/i.test(part)) kinds.add('lint');
    if (/^(?:goose|migrate|flyway|liquibase)\s+.*\b(?:status|validate|version)\b/i.test(part) ||
        (/^(?:goose|migrate|flyway|liquibase)\s+.*\b(?:up|down|down-to|migrate)\b/i.test(part) &&
         /\b(?:localhost|127\.0\.0\.1|fixture|disposable|test)\b/i.test(part))) kinds.add('migration');
    if (/^(?:go test\s+.*-bench|cargo bench\b|hyperfine\b|pgbench\b|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?bench)/i.test(part)) kinds.add('benchmark');
  }
  if (/\b(?:psql|mysql|sqlite3)\s/i.test(command) && /\bEXPLAIN\b/i.test(command)) kinds.add('plan');
  return [...kinds];
}

export function recordCheck(run, event) {
  const command = event.tool_input?.command || '';
  const kinds = checkKinds(command);
  if (!kinds.length) return;
  const result = event.tool_response || {};
  const code = result.exitCode ?? result.exit_code ?? result.code;
  const output = typeof result === 'string' ? result : [result.stdout, result.stderr,event.error].join('\n');
  const failed = event.hook_event_name === 'PostToolUseFailure' || result.interrupted ||
    (code != null && String(code) !== '0') || /(?:^|\n)(?:FAIL(?:\s|$)|--- FAIL|ERROR:|FATAL:)|\b[1-9]\d* (?:tests? )?failed\b/im.test(output);
  // A pipeline or trailing "echo" can hide a failed command. A pre-hook
  // admission or a background launch alone is never evidence of success.
  const ambiguous = /\||(?:^|[^&])&(?!&)|;|\n/.test(command.replace(/;(?=["']\s*$)/, '')) ||
    result.backgroundTaskId || result.isAsync || event.tool_input?.run_in_background;
  const completed = !ambiguous && (String(code) === '0' ||
    (typeof result.stdout === 'string' && result.interrupted === false && !result.returnCodeInterpretation));
  const evidence = run.evidence ??= {};
  for (const kind of kinds) {
    const empty = kind === 'test' && /no tests? (?:to run|ran|found)|no test files|\b0 tests? collected|^# tests 0\b/im.test(output) &&
      !output.split(/\r?\n/).some(line => !/no tests? (?:to run|files)/i.test(line) && /^(?:ok\s+|.*\b[1-9]\d* (?:tests? )?passed)/i.test(line));
    evidence[kind] = failed ? 'failed' : empty ? 'empty' : completed ? 'passed' : 'unknown';
  }
  if (kinds.includes('test') && !kinds.includes('benchmark')) observeTests(run,event,output,ambiguous,evidence.test);
  if (run.mode==='benchmark') {
    if (kinds.includes('benchmark')) {
      run.experimentSeq=(run.experimentSeq || 0)+1;
      delete run.benchDraft;
      delete run.benchmark;
      delete run.currentMeasurement;
      goSample(run,event,output);
    }
    return;
  }
  if (!failed && completed && ((kinds.includes('plan') && /execution time:\s*\d|actual time=\d/i.test(output)) ||
    (kinds.includes('benchmark') && /\d\s*(?:ns\/op|ms\/op|tps\b|ms\b|s ±)/i.test(output)))) {
    run.measurements = (run.measurements || 0) + 1;
    const key = hash(run.id + command.trim());
    const rev = run.revision || 0;
    run.samples ??= [];
    if (run.samples.some(sample => sample.key === key && sample.rev < rev)) run.currentMeasurement = true;
    if (run.samples.length < 40) run.samples.push({ key, rev });
  }
}

const fields = {
  test: /(?:\btests?\b|go test|pytest|тест[ыаов]*)/iu,
  build: /(?:\bbuild\b|сборк[аиу])/iu,
  vet: /\b(?:go )?vet\b/i,
  lint: /\blint(?:er)?\b|golangci-lint|линт/iu,
  migration: /\b(?:migrations?|goose|flyway|liquibase)\b|миграци/iu
};

export function claimIssue(run, prose) {
  const evidence = run.evidence || {};
  for (const line of prose.split(/[\n;]+|[.!?]\s+/)) {
    if (/\b(?:not measured|not run|not verified|unverified|hypothesis|estimate[ds]?|expected|target|skipped)\b|не (?:измер|запуска|провер|подтверж)|гипотез|ожидаем|прогноз|оценк[аи]/iu.test(line)) continue;
    const speed = /(?:\d+(?:[.,]\d+)?\s*(?:x\b|×|раз[а]?\s|%|s\b|ms\b|[сc]\s|сек|мс|миллисекунд))|(?:→|->)\s*(?:единиц|миллисекунд)/iu;
    if (speed.test(line) && /(?:faster|speed.?up|reduced|improv|down from|from .+ to |\d.*(?:→|->)|ускор|снизил|быстрее|сократ)/iu.test(line) &&
        !run.currentMeasurement) {
      return 'Remove the speedup claim. Record comparable baseline and current timings with the same benchmark command. A query plan alone shows no speedup.';
    }
    if (!/(?:\b(?:pass(?:ed|ing)?|successful(?:ly)?|succeeded|green|ok|clean|0 issues?|exit(?:\s*code)?[ :=]+0)\b|✅|зелен|зелён|прош[её]?л|успеш|без ошиб|0 проблем|код выхода[ :=]+0)/iu.test(line)) continue;
    if (/did not pass|not (?:green|clean|successful)|не прош|неуспеш|не все/iu.test(line)) continue;
    for (const [kind, pattern] of Object.entries(fields)) {
      if (pattern.test(line) && evidence[kind] !== 'passed') {
        return 'Unsupported ' + kind + ' success claim. Check the latest exit status on the current revision or explicitly report missing evidence.';
      }
    }
    if (/(?:all (?:checks|gates)|все проверки)/iu.test(line) &&
        (!Object.keys(evidence).length || Object.values(evidence).some(state => state !== 'passed'))) {
      return 'Report individual observed check results. Some outcomes are missing, failed or ambiguous.';
    }
  }
}

export function languageIssue(text) {
  const prose = text.replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~)|\x60[^\x60\n]*\x60|https?:\/\/\S+|^>.*$/gm, '');
  const seen = new Set();
  for (const paragraph of prose.split(/\n\s*\n/)) {
    const key = paragraph.trim().replace(/\s+/g, ' ').toLowerCase();
    if (key.length < 60) continue;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  for (const line of prose.split('\n')) {
    const plain = line.replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, '');
    if (/(?:\p{Script=Cyrillic}{2,}\s*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{1,8}\s+\p{Script=Cyrillic}{2,}|\p{Script=Latin}{3,}\s*[\p{Script=Han}]{1,6}\s+\p{Script=Latin}{3,})/u.test(plain)) return true;
    if (/\uFFFD{2,}|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(line)) return true;
    // Allow ordinary bilingual technical prose, names, and CJK sentences.
    const cyr = (line.match(/\p{Script=Cyrillic}/gu) || []).length;
    const latin = (line.match(/\p{Script=Latin}/gu) || []).length;
    const foreign = (line.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Devanagari}]/gu) || []).length;
    if (foreign && foreign < 12 && cyr >= 5 && /(?:\p{Script=Cyrillic}[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]\p{Script=Cyrillic})/u.test(line)) return true;
    if (foreign && foreign < 12 && cyr > 10 && latin > 5 && /\p{Script=Cyrillic}\p{Script=Latin}|\p{Script=Latin}\p{Script=Cyrillic}|[\p{Script=Cyrillic}\p{Script=Latin}][\p{Script=Han}\p{Script=Hiragana}]/u.test(line)) return true;
    if ((line.match(/(?:\p{Script=Cyrillic}+\p{Script=Latin}+|\p{Script=Latin}+\p{Script=Cyrillic}+)/gu) || []).length >= 3) return true;
    if (/(?:^|\s)(\p{L}{3,})(?:[ \t]+\1){5,}(?=\s|[.!?]|$)/iu.test(line)) return true;
    const words = line.match(/\p{L}{3,}/gu) || [];
    if (words.length >= 16 && latin > 18 && cyr > 18) {
      const scripts = words.map(word => /\p{Script=Cyrillic}/u.test(word));
      const switches = scripts.filter((value, i) => i && value !== scripts[i - 1]).length;
      if (switches >= 10 && switches > words.length * 0.65) return true;
    }
  }
  return false;
}
