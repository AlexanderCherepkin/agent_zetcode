import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidWebhookUrl } from './webhook-validator.js';

test('валидный https URL (telegram-стиль)', () => {
  const r = isValidWebhookUrl('https://api.telegram.org/bot123456:ABCDEF/sendMessage');
  assert.equal(r.valid, true);
  assert.match(r.url, /^https:\/\//);
});

test('валидный http URL (локальный dev)', () => {
  const r = isValidWebhookUrl('http://localhost:8080/webhook');
  assert.equal(r.valid, true);
});

test('валидный URL с путём и query', () => {
  const r = isValidWebhookUrl('https://hooks.example.com/v1/forms?source=site');
  assert.equal(r.valid, true);
});

test('плейсхолдер <TOKEN> отклоняется', () => {
  const r = isValidWebhookUrl('https://api.telegram.org/bot<TOKEN>/sendMessage');
  assert.equal(r.valid, false);
  assert.match(r.reason, /плейсхолдер.*<TOKEN>/i);
});

test('плейсхолдер {token} отклоняется', () => {
  const r = isValidWebhookUrl('https://api.example.com/webhook/{token}');
  assert.equal(r.valid, false);
  assert.match(r.reason, /плейсхолдер/i);
});

test('YOUR_TOKEN отклоняется', () => {
  const r = isValidWebhookUrl('https://api.example.com/YOUR_TOKEN_here');
  assert.equal(r.valid, false);
  assert.match(r.reason, /плейсхолдер/i);
});

test('пустая строка отклоняется', () => {
  const r = isValidWebhookUrl('');
  assert.equal(r.valid, false);
  assert.match(r.reason, /не задан/i);
});

test('undefined / null / число отклоняются', () => {
  assert.equal(isValidWebhookUrl(undefined).valid, false);
  assert.equal(isValidWebhookUrl(null).valid, false);
  assert.equal(isValidWebhookUrl(123).valid, false);
});

test('относительный URL отклоняется', () => {
  const r = isValidWebhookUrl('/api/forms');
  assert.equal(r.valid, false);
  assert.match(r.reason, /не является валидным URL/i);
});

test('ftp:// отклоняется', () => {
  const r = isValidWebhookUrl('ftp://example.com/webhook');
  assert.equal(r.valid, false);
  assert.match(r.reason, /http:\/\/ или https:\/\//i);
});

test('URL с двойной кавычкой отклоняется (защита от JS-инъекции)', () => {
  const r = isValidWebhookUrl('https://example.com/"evil"');
  assert.equal(r.valid, false);
  assert.match(r.reason, /недопустимые в URL/i);
});

test('URL с переводом строки отклоняется', () => {
  const r = isValidWebhookUrl('https://example.com/hook\nmalicious');
  assert.equal(r.valid, false);
});

test('слово "token" в пути НЕ считается плейсхолдером', () => {
  // Это законный URL — не надо переусердствовать
  const r = isValidWebhookUrl('https://api.example.com/webhook/token');
  assert.equal(r.valid, true);
});
