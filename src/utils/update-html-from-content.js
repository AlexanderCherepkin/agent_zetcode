import * as cheerio from 'cheerio';

/**
 * Экранирует HTML-спецсимволы в строке.
 * Нужно, потому что мы вставляем `<br>` через .html() —
 * без экранирования текст вида "5 < 10" может быть съеден парсером.
 */
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Устанавливает текстовое содержимое элемента с преобразованием \n и \r\n в <br>.
 * Для однострочного текста используется безопасный .text().
 */
function setTextWithLineBreaks($el, text) {
  if (!/[\r\n]/.test(text)) {
    $el.text(text);
    return;
  }
  const safe = escapeHtml(text).replace(/\r?\n/g, '<br>');
  $el.html(safe);
}

/**
 * Пересобирает SplitText-элемент (по одному <span> на символ).
 * SplitText не поддерживает переносы строк (каждый символ — inline-block),
 * поэтому \n нормализуем в пробел, чтобы не терять контент.
 */
function rebuildSplitText($, $el, text) {
  const sanitized = String(text).replace(/[\r\n]+/g, ' ');

  const sampleChar = $el.find('span span, div span, span').first();
  const charClass = sampleChar.length ? sampleChar.attr('class') || '' : '';
  const charStyle = sampleChar.length ? sampleChar.attr('style') || '' : '';

  $el.empty();
  Array.from(sanitized).forEach((ch) => {
    const spanChar = $('<span></span>');
    if (charClass) spanChar.attr('class', charClass);
    if (charStyle) spanChar.attr('style', charStyle);
    spanChar.css('display', 'inline-block');
    spanChar.text(ch === ' ' ? '\u00A0' : ch);
    $el.append(spanChar);
  });
}

/**
 * Применяет content.json к HTML-строке и возвращает обновлённую HTML-строку.
 *
 * @param {string} htmlString — исходный HTML
 * @param {object} content — распарсенный content.json ({ texts, images, videos, backgrounds })
 * @param {object} [options]
 * @param {boolean} [options.stripAgentAttrs=false] — удалить data-agent-* атрибуты (для prod-build)
 * @param {boolean} [options.removeBridgeScript=false] — удалить <script src="…agent-content-bridge.js">
 * @returns {string} обновлённый HTML
 */
export function updateHtmlFromContent(htmlString, content, options = {}) {
  const $ = cheerio.load(htmlString);

  // 1. Тексты
  Object.entries(content?.texts || {}).forEach(([key, val]) => {
    if (typeof val !== 'string') return;
    $(`[data-agent-text="${key}"]`).each((_, el) => {
      const $el = $(el);
      if ($el.attr('data-agent-split-text') === 'chars') {
        rebuildSplitText($, $el, val);
      } else {
        setTextWithLineBreaks($el, val);
      }
    });
  });

  // 2. Картинки
  Object.entries(content?.images || {}).forEach(([key, imgObj]) => {
    if (!imgObj || !imgObj.src) return;
    $(`[data-agent-img="${key}"]`).each((_, el) => {
      const $el = $(el);
      $el.attr('src', imgObj.src);
      $el.removeAttr('srcset');
      if (imgObj.alt !== undefined) $el.attr('alt', imgObj.alt);
    });
  });

  // 3. Видео
  Object.entries(content?.videos || {}).forEach(([key, vidObj]) => {
    if (!vidObj || !vidObj.src) return;
    $(`[data-agent-video="${key}"]`).each((_, el) => {
      const $el = $(el);
      $el.attr('src', vidObj.src);
      $el.find('source').attr('src', vidObj.src);
      if (vidObj.poster) $el.attr('poster', vidObj.poster);
    });
  });

  // 4. Фоны
  Object.entries(content?.backgrounds || {}).forEach(([key, bgData]) => {
    const bgUrl = typeof bgData === 'string' ? bgData : bgData?.src;
    if (!bgUrl) return;
    $(`[data-agent-bg="${key}"]`).each((_, el) => {
      const $el = $(el);
      const currentStyle = $el.attr('style') || '';
      const newBgRule = `background-image: url("${bgUrl}")`;
      if (currentStyle.includes('background-image')) {
        $el.attr(
          'style',
          currentStyle.replace(/background-image:[^;]+(;|$)/i, newBgRule + ';')
        );
      } else {
        $el.attr('style', `${currentStyle}; ${newBgRule};`);
      }
    });
  });

  // 5. Опциональная очистка (prod-build)
  if (options.stripAgentAttrs) {
    $('[data-agent-text]').removeAttr('data-agent-text');
    $('[data-agent-img]').removeAttr('data-agent-img');
    $('[data-agent-video]').removeAttr('data-agent-video');
    $('[data-agent-bg]').removeAttr('data-agent-bg');
    $('[data-agent-split-text]').removeAttr('data-agent-split-text');
    $('[data-agent-applied-text]').removeAttr('data-agent-applied-text');
    $('[data-agent-js-idx]').removeAttr('data-agent-js-idx');
    $('[data-agent-css-idx]').removeAttr('data-agent-css-idx');
    $('[data-agent-orig-action]').removeAttr('data-agent-orig-action');
    $('[data-agent-orig-href]').removeAttr('data-agent-orig-href');
  }

  if (options.removeBridgeScript) {
    $('script[src*="agent-content-bridge.js"]').remove();
  }

  return $.html();
}