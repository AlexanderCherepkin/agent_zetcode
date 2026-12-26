/**
 * Проверка formWebhookUrl перед внедрением в HTML.
 *
 * Отбраковывает:
 *   - пустые / нестроковые значения
 *   - незаменённые плейсхолдеры: <TOKEN>, {token}, YOUR_TOKEN, %TOKEN%, __TOKEN__
 *   - символы, ломающие JS-строку: " ' ` < > \n \r
 *   - относительные URL (должен быть абсолютный)
 *   - не-http(s) протоколы (ftp://, file://, javascript:)
 *
 * Возвращает: { valid: true, url } или { valid: false, reason }.
 *
 * @param {string} url
 * @returns {{ valid: true, url: string } | { valid: false, reason: string }}
 */
export function isValidWebhookUrl(url) {
  if (typeof url !== 'string' || url.trim().length === 0) {
    return { valid: false, reason: 'formWebhookUrl не задан или пустой' };
  }
  const trimmed = url.trim();

  // Плейсхолдеры, которые оставляют по невнимательности
  const placeholders = [
    { re: /<[^>]+>/, name: 'угловые скобки (<TOKEN>)' },
    { re: /\{[^}]+\}/, name: 'фигурные скобки ({TOKEN})' },
    { re: /YOUR[_-][A-Z0-9_]+/i, name: 'YOUR_TOKEN' },
    { re: /%[A-Z0-9_]{3,}%/i, name: '%TOKEN%' },
    { re: /__[A-Z0-9_]{3,}__/i, name: '__TOKEN__' }
  ];
  for (const { re, name } of placeholders) {
    if (re.test(trimmed)) {
      return {
        valid: false,
        reason: `formWebhookUrl содержит плейсхолдер (${name}): "${trimmed}"`
      };
    }
  }

  // Опасные символы — сломают строку JS при внедрении в HTML (<script>...</script>)
  if (/["'`\n\r<>]/.test(trimmed)) {
    return {
      valid: false,
      reason:
        'formWebhookUrl содержит символы, недопустимые в URL (кавычки / угл. скобки / переносы строк)'
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: `formWebhookUrl не является валидным URL: "${trimmed}"` };
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return {
      valid: false,
      reason: `formWebhookUrl должен использовать http:// или https:// (получено ${parsed.protocol})`
    };
  }

  return { valid: true, url: parsed.href };
}
