import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateHtmlFromContent } from './update-html-from-content.js';

test('single-line text: заменяется без <br>', () => {
  const html = '<p data-agent-text="t1">old</p>';
  const out = updateHtmlFromContent(html, { texts: { t1: 'new' } });
  assert.match(out, /<p data-agent-text="t1">new<\/p>/);
  assert.doesNotMatch(out, /<br>/);
});

test('multi-line \\n: превращается в <br>', () => {
  const html = '<p data-agent-text="t1">old</p>';
  const out = updateHtmlFromContent(html, { texts: { t1: 'line1\nline2' } });
  assert.match(out, /<p data-agent-text="t1">line1<br>line2<\/p>/);
});

test('multi-line \\r\\n: превращается в <br>', () => {
  const html = '<p data-agent-text="t1">old</p>';
  const out = updateHtmlFromContent(html, { texts: { t1: 'a\r\nb' } });
  assert.match(out, /<p data-agent-text="t1">a<br>b<\/p>/);
});

test('HTML-спецсимволы экранируются', () => {
  const html = '<p data-agent-text="t1">old</p>';
  const out = updateHtmlFromContent(html, { texts: { t1: '5 < 10 & 10 > 5' } });
  assert.match(out, /5 &lt; 10 &amp; 10 &gt; 5/);
});

test('split-text пересобирается по символам', () => {
  const html =
    '<h1 data-agent-text="t1" data-agent-split-text="chars"><span class="c">x</span></h1>';
  const out = updateHtmlFromContent(html, { texts: { t1: 'hi' } });
  // должно быть 2 span-а (h, i)
  const spanCount = (out.match(/<span/g) || []).length;
  assert.equal(spanCount, 2);
});

test('split-text нормализует \\n в пробел', () => {
  const html =
    '<h1 data-agent-text="t1" data-agent-split-text="chars"><span class="c">x</span></h1>';
  const out = updateHtmlFromContent(html, { texts: { t1: 'a\nb' } });
  assert.doesNotMatch(out, /<br>/);
  assert.match(out, /(&nbsp;|\u00A0)/);
  assert.equal((out.match(/<span/g) || []).length, 3);
});

test('stripAgentAttrs удаляет data-agent-* и <br> остаётся', () => {
  const html =
    '<p data-agent-text="t1" data-agent-split-text="chars">old</p>';
  const out = updateHtmlFromContent(
    html,
    { texts: { t1: 'new' } },
    { stripAgentAttrs: true }
  );
  assert.doesNotMatch(out, /data-agent-/);
});

test('removeBridgeScript удаляет <script src*="agent-content-bridge.js">', () => {
  const html =
    '<html><body><script src="./js/agent-content-bridge.js"></script></body></html>';
  const out = updateHtmlFromContent(html, {}, { removeBridgeScript: true });
  assert.doesNotMatch(out, /agent-content-bridge/);
});

test('отсутствующий элемент — no-op, не падает', () => {
  const html = '<p>без маркеров</p>';
  const out = updateHtmlFromContent(html, { texts: { t1: 'new' } });
  assert.match(out, /<body><p>без маркеров<\/p><\/body>/);
  assert.doesNotMatch(out, /new/);
});

test('non-string в texts пропускается без падения', () => {
  const html = '<p data-agent-text="t1">old</p>';
  const out = updateHtmlFromContent(html, { texts: { t1: null } });
  assert.match(out, /<p data-agent-text="t1">old<\/p>/);
});

