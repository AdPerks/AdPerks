import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(
  new URL('../.github/workflows/quality-checks.yml', import.meta.url),
  'utf8'
);

test('CI actions are pinned to verified full-length immutable commit SHAs', () => {
  assert.match(
    workflow,
    /uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\.0\.1/
  );
  assert.match(
    workflow,
    /uses: actions\/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7\.2\.0/
  );
  assert.doesNotMatch(workflow, /uses: actions\/(?:checkout|setup-node)@v\d+/);
});

test('CI has read-only repository permissions and does not persist checkout credentials', () => {
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /pull_request_target|workflow_run/);
});
