import 'dotenv/config';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import * as cheerio from 'cheerio';
import { isValidWebhookUrl } from './webhook-validator.js';

const SITE_DIR = path.resolve('output', 'site_clone');
const SITE_CONTENT_PATH = path.resolve('output', 'site_clone', 'content.json');
const NEXT_CONTENT_PATH = path.resolve('output', 'generated_nextjs_project', 'data', 'content.json');
const CONFIG_PATH = path.resolve('rebrand-config.json');

// Загружаем настройки LLM из rebrand-config.json с override из ENV.
// Прецедент: ENV > rebrand-config.json → встроенный дефолт.
// Дефолт "gemma-4-12b-vision" выбран потому, что start_qwen.sh грузит модель
// с --mmproj (vision-проектор). Если нужна text-only модель — переопределите
// в rebrand-config.json (поле llm.model) или через ENV LLM_MODEL.
function loadLlmConfig() {
  let fileCfg = {};
  try {
    const parsed = JSON.parse(fsSync.readFileSync(CONFIG_PATH, 'utf-8'));
    if (parsed && typeof parsed === 'object') fileCfg = parsed;
  } catch { /* файла ещё нет или он битый — используем дефолты */ }
  const llm = (fileCfg.llm && typeof fileCfg.llm === 'object') ? fileCfg.llm : {};
  return {
    apiUrl: process.env.LLM_API_URL || llm.apiUrl || 'http://127.0.0.1:8080/v1/chat/completions',
    model:  process.env.LLM_MODEL   || llm.model  || 'gemma-4-12b-vision'
  };
}

const LLM_CONFIG  = loadLlmConfig();
const LLM_API_URL = LLM_CONFIG.apiUrl;
const LLM_MODEL   = LLM_CONFIG.model;

// Шаблон конфигурации по умолчанию (создается автоматически при первом запуске)
const DEFAULT_REBRAND_CONFIG = {
  targetTheme: 'Премиальный сервис: индивидуальный подбор, проверка и доставка автомобилей под ключ',
  brandName: 'AERO MOTORS',
  toneOfVoice: 'Премиальный, уверенный, лаконичный, без воды и штампов (стиль Awwwards)',
  keepLengthStrict: true,
  maxLengthDeviationRatio: 1.35,
  generateSEO: true,
  // Перезаписывать ли alt у картинок на "{brandName} — {targetTheme} #N".
  // По умолчанию false: оригинальный alt сохраняется в _originalAlt и не трогается.
  // Установите true, чтобы вернуть старое поведение (alt переписывается).
  overwriteAlt: false,
  formWebhookUrl: 'https://api.telegram.org/bot<TOKEN>/sendMessage',
  llm: {
    apiUrl: 'http://127.0.0.1:8080/v1/chat/completions',
    model: 'gemma-4-12b-vision'
  },
  exactReplacements: {
    'Example': 'AERO MOTORS',
    '+1 (000) 000-0000': '+375 (29) 000-00-00',
    'info@example.com': 'vip@aeromotors.by'
  },
  customImageReplacements: {},
  customVideoReplacements: {}
};

// Проверка, нужно ли вообще отправлять строку в ИИ (пропускаем голые цифры, артикулы, знаки)
function shouldRewriteText(str) {
  if (!str || typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (trimmed.length < 2) return false;
  if (/^[\d\s.,:%$€£₽+-/()]+$/.test(trimmed)) return false;
  return true;
}

// 1. Применение жесткого словаря замен (exactReplacements)
function applyExactDictionary(text, dictionary) {
  let result = text;
  for (const [fromWord, toWord] of Object.entries(dictionary || {})) {
    if (!fromWord) continue;
    const escaped = fromWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(escaped, 'gi'), toWord);
  }
  return result;
}

// 2. Извлечение чистого JSON из ответа локальной LLM
function parseJsonSafely(rawText) {
  const cleaned = rawText
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1) {
    throw new Error('В ответе LLM не найден JSON-объект');
  }
  return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
}

// 3. Отправка пачки текстов (батча) в локальный llama-server с учетом метаданных (контекста)
async function rewriteBatchWithLLM(batchObj, metaObj, cfg) {
  const annotatedBatch = {};
  for (const [key, val] of Object.entries(batchObj)) {
    annotatedBatch[key] = {
      original: val,
      maxChars: Math.max(val.length + 6, Math.round(val.length * (cfg.maxLengthDeviationRatio || 1.35))),
      tag: metaObj?.[key]?.tag || 'unknown',
      context: metaObj?.[key]?.section || 'general'
    };
  }

  const systemPrompt = `Ты — главный креативный копирайтер премиальных сайтов Awwwards.
Твоя задача — переписать значения текстовых узлов сайта на новую тематику, полностью изменив формулировки (чтобы текст на 100% отличался от оригинала), но СОХРАНИВ их роль в интерфейсе (заголовок остается заголовком, кнопка — кнопкой, пункт меню — пунктом меню).

ЖЁСТКИЕ ПРАВИЛА:
1. Новая тематика сайта: "${cfg.targetTheme}".
2. Название бренда: "${cfg.brandName}".
3. Стиль текста (Tone of Voice): "${cfg.toneOfVoice}".
4. Язык результата: Русский.
5. КРИТИЧЕСКИ ВАЖНО: Учитывай поле "tag"! Если это "h1" — это главный оффер. Если "a" или "button" — это призыв к действию (CTA), он должен быть коротким. Если "p" — это абзац.
6. Длина нового текста для каждого ключа НЕ ДОЛЖНА превышать параметр "maxChars" (иначе сломается анимация SplitText и сетка сайта!).
7. Верни ТОЛЬКО валидный плоский JSON-объект формата {"txt_1": "новый текст", "txt_2": "новый текст"} без пояснений и без markdown-оберток.`;

  const userPrompt = `Перепиши следующие элементы под тематику "${cfg.targetTheme}" (бренд "${cfg.brandName}"):\n${JSON.stringify(
    annotatedBatch,
    null,
    2
  )}`;

  const response = await fetch(LLM_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: LLM_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.35,
      max_tokens: 2500
    })
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} от локального LLM-сервера`);
  }

  const data = await response.json();
  const contentStr = data.choices?.[0]?.message?.content || '';
  return parseJsonSafely(contentStr);
}

// 4. ИИ-Генератор SEO
async function generateSEOWithLLM(cfg) {
  const systemPrompt = `Ты — SEO-специалист премиальных брендов. 
Тематика сайта: "${cfg.targetTheme}". Бренд: "${cfg.brandName}".
Сгенерируй мета-теги для главной страницы.
Верни ТОЛЬКО валидный плоский JSON: { "title": "...", "description": "...", "og_title": "...", "og_description": "..." } без пояснений.`;

  try {
    const response = await fetch(LLM_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LLM_MODEL,
        messages: [{ role: 'system', content: systemPrompt }],
        temperature: 0.4,
        max_tokens: 500
      })
    });
    if (!response.ok) throw new Error('HTTP Error');
    const data = await response.json();
    return parseJsonSafely(data.choices[0].message.content);
  } catch (err) {
    console.warn('   ⚠️ Не удалось сгенерировать SEO через ИИ, применяю базовый шаблон.');
    return {
      title: `${cfg.brandName} — ${cfg.targetTheme.split(':')[0]}`,
      description: cfg.targetTheme,
      og_title: `${cfg.brandName} — ${cfg.targetTheme.split(':')[0]}`,
      og_description: cfg.targetTheme
    };
  }
}

// 5. Внедрение SEO и (опционально) перехватчика форм во все HTML
async function injectSeoAndFormsToHtml(cfg, seoData, options = {}) {
  const { skipForms = false } = options;

  const files = await fs.readdir(SITE_DIR);
  const htmlFiles = files.filter(f => f.endsWith('.html') && f !== 'raw_template.html');

  const formHandlerScript = `
<!-- Интеграция универсального обработчика заявок Agent -->
<script id="agent-form-handler">
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('form').forEach(form => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = form.querySelector('button[type="submit"], input[type="submit"]');
        const originalText = btn ? (btn.innerText || btn.value) : '';
        if (btn) btn.innerText = 'Отправка...';
        
        const formData = new FormData(form);
        const data = Object.fromEntries(formData.entries());
        data._brand = "${cfg.brandName}";
        data._sourceUrl = window.location.href;
        
        try {
          await fetch("${cfg.formWebhookUrl}", {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          });
          if (btn) btn.innerText = 'Успешно!';
          form.reset();
          setTimeout(() => { if (btn) btn.innerText = originalText; }, 3000);
        } catch (err) {
          if (btn) btn.innerText = 'Ошибка';
          setTimeout(() => { if (btn) btn.innerText = originalText; }, 3000);
        }
      });
    });
  });
</script>
`;

  let updatedFiles = 0;
  for (const file of htmlFiles) {
    const htmlPath = path.join(SITE_DIR, file);
    const rawHtml = await fs.readFile(htmlPath, 'utf-8');
    const $ = cheerio.load(rawHtml);

    // Подмена SEO
    if (seoData) {
      if ($('title').length) $('title').text(seoData.title);
      else $('head').append(`<title>${seoData.title}</title>`);

      if ($('meta[name="description"]').length) $('meta[name="description"]').attr('content', seoData.description);
      else $('head').append(`<meta name="description" content="${seoData.description}">`);

      if ($('meta[property="og:title"]').length) $('meta[property="og:title"]').attr('content', seoData.og_title);
      else $('head').append(`<meta property="og:title" content="${seoData.og_title}">`);

      if ($('meta[property="og:description"]').length) $('meta[property="og:description"]').attr('content', seoData.og_description);
      else $('head').append(`<meta property="og:description" content="${seoData.og_description}">`);
    }

    // Внедрение скрипта форм (защита от дублей + опциональный skip)
    $('#agent-form-handler').remove();
    if (!skipForms) {
      if ($('body').length) $('body').append(formHandlerScript);
      else $.root().append(formHandlerScript);
    }

    await fs.writeFile(htmlPath, $.html(), 'utf-8');
    updatedFiles++;
  }
  return updatedFiles;
}

// 6. Главная функция трансформации content.json
async function runContentRebrander() {
  const args = process.argv.slice(2);
  const dictOnlyMode = args.includes('--dict-only');
  const skipFormsFlag = args.includes('--skip-forms');
  const cliThemeArg = args.find((a) => !a.startsWith('--'));

  // Если файла rebrand-config.json ещё нет — создаем его
  if (!fsSync.existsSync(CONFIG_PATH)) {
    await fs.writeFile(CONFIG_PATH, JSON.stringify(DEFAULT_REBRAND_CONFIG, null, 2), 'utf-8');
    console.log('📝 Создан шаблон настроек ребрендинга: rebrand-config.json');
  }

  const cfg = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf-8'));

  // Миграция: дополняем конфиг недостающими полями из DEFAULT_REBRAND_CONFIG.
  // Полезно для старых конфигов, созданных до появления overwriteAlt / llm.
  let cfgMigrated = false;
  for (const [k, v] of Object.entries(DEFAULT_REBRAND_CONFIG)) {
    if (cfg[k] === undefined) { cfg[k] = v; cfgMigrated = true; }
  }
  if (cfgMigrated) {
    await fs.writeFile(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
    console.log('📝 rebrand-config.json дополнен новыми полями по умолчанию (overwriteAlt, llm).');
  }

  if (cliThemeArg) {
    cfg.targetTheme = cliThemeArg;
    await fs.writeFile(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
  }

  if (!fsSync.existsSync(SITE_CONTENT_PATH)) {
    console.error('❌ Файл output/site_clone/content.json не найден! Сначала спарсите сайт.');
    return;
  }

  // === ВАЛИДАЦИЯ formWebhookUrl ===
  // В режиме --dict-only формы не внедряются и webhook не проверяется:
  // пользователь явно попросил только словарную замену, без ИИ и без форм.
  let shouldInjectForms = true;

  if (dictOnlyMode) {
    console.log('\nℹ️  [Webhook] Режим --dict-only — формы не будут внедрены, webhook не проверяется.');
    shouldInjectForms = false;
  } else {
    const webhookCheck = isValidWebhookUrl(cfg.formWebhookUrl);
    if (!webhookCheck.valid) {
      console.warn(`\n⚠️  [Webhook] ${webhookCheck.reason}`);
      if (skipFormsFlag) {
        console.log('   ℹ️  Флаг --skip-forms активен — формы не будут внедрены. Ребрендинг продолжается.');
        shouldInjectForms = false;
      } else {
        console.error('   ❌ Исправьте formWebhookUrl в rebrand-config.json или запустите:');
        console.error('      npm run rebrand -- --skip-forms');
        console.error('   📖 Пример валидного URL: https://api.telegram.org/bot1234567890:ABCdef.../sendMessage');
        process.exit(1);
      }
    } else if (skipFormsFlag) {
      console.log('\nℹ️  [Webhook] Флаг --skip-forms активен — формы не будут внедрены (webhook валиден, но пропущен явно).');
      shouldInjectForms = false;
    }
  }

  // Делаем страховочный снапшот через Стража (Guardian) перед началом
  try {
    execSync('node src/utils/agent-guardian.js snapshot "Перед запуском Content Rebrander"', {
      stdio: 'ignore'
    });
  } catch {}

  console.log('\n🎨 =============================================================');
  console.log('🎨 ЗАПУСК ТРАНСФОРМАТОРА КОНТЕНТА (CONTENT REBRANDER)');
  console.log(`🎨 • Тематика: ${cfg.targetTheme}`);
  console.log(`🎨 • Бренд:    ${cfg.brandName}`);
  console.log(`🎨 • Режим:    ${dictOnlyMode ? 'Только словарь (--dict-only)' : 'Словарь + ИИ-рерайт + SEO'}`);
  console.log(`🎨 • Формы:    ${shouldInjectForms ? 'будут внедрены' : 'пропущены'}`);
  console.log(`🎨 • Alt:      ${cfg.overwriteAlt === true ? 'переписывается' : 'сохраняется (оригинал в _originalAlt)'}`);
  console.log(`🎨 • LLM:      ${LLM_MODEL} @ ${LLM_API_URL}`);
  console.log('🎨 =============================================================\n');

  const content = JSON.parse(await fs.readFile(SITE_CONTENT_PATH, 'utf-8'));
  const texts = content.texts || {};
  const meta = content._meta || {};
  const allKeys = Object.keys(texts);

  // Сохраняем оригинал
  if (!content._originalTexts) {
    content._originalTexts = { ...texts };
  }

  // ШАГ 1: Применяем точный словарь замен
  let dictReplacedCount = 0;
  for (const key of allKeys) {
    const updated = applyExactDictionary(texts[key], cfg.exactReplacements);
    if (updated !== texts[key]) {
      texts[key] = updated;
      dictReplacedCount++;
    }
  }
  console.log(`[1/4] Точных замен по словарю выполнено: ${dictReplacedCount}`);

  // ШАГ 2: Пакетный ИИ-рерайт
  if (!dictOnlyMode) {
    const keysToRewrite = allKeys.filter((k) => shouldRewriteText(texts[k]));
    const BATCH_SIZE = 18;
    let rewrittenCount = 0;

    console.log(
      `[2/4] Отправка ${keysToRewrite.length} текстовых блоков в локальную LLM пачками по ${BATCH_SIZE} шт...`
    );

    for (let i = 0; i < keysToRewrite.length; i += BATCH_SIZE) {
      const batchKeys = keysToRewrite.slice(i, i + BATCH_SIZE);
      const batchPayload = {};
      batchKeys.forEach((k) => {
        batchPayload[k] = texts[k];
      });

      const batchNum = Math.floor(i / BATCH_SIZE) + 1;
      const totalBatches = Math.ceil(keysToRewrite.length / BATCH_SIZE);
      console.log(`   ⏳ Рерайт пачки [${batchNum}/${totalBatches}] (${batchKeys[0]} .. ${batchKeys[batchKeys.length - 1]})...`);

      try {
        const aiResult = await rewriteBatchWithLLM(batchPayload, meta, cfg);

        for (const k of batchKeys) {
          const candidate = aiResult[k];
          if (typeof candidate === 'string' && candidate.trim().length > 0) {
            const origLen = texts[k].length;
            // Тот же лимит, что сообщён LLM в промпте (maxChars):
            //   max(origLen + 6, round(origLen * maxLengthDeviationRatio))
            // Раньше здесь стояло 1.65× и +15 — валидация была мягче промпта,
            // из-за чего LLM мог систематически превышать заявленный лимит.
            const maxAllowed = Math.max(
              origLen + 6,
              Math.round(origLen * (cfg.maxLengthDeviationRatio || 1.35))
            );

            if (cfg.keepLengthStrict && candidate.length > maxAllowed && origLen < 35) {
              console.warn(
                `      ⚠️ Ключ ${k}: ИИ превысил длину для короткой кнопки (${candidate.length} > ${maxAllowed}). Сохранен компактный срез.`
              );
              texts[k] = candidate.split(/[.,!?;—-]/)[0].trim().slice(0, maxAllowed);
            } else {
              texts[k] = candidate.trim();
            }
            rewrittenCount++;
          }
        }
      } catch (err) {
        console.warn(`   ⚠️ Пачка #${batchNum} пропущена (${err.message}). Проверьте, запущен ли llama-server на порту 8080.`);
        break;
      }
    }
    console.log(`   ✅ Переписано текстовых узлов через ИИ: ${rewrittenCount}`);
  } else {
    console.log('[2/4] ИИ-рерайт пропущен (активен режим --dict-only).');
  }

  // ШАГ 3: Обновление путей к картинкам, видео, SEO-тегов, форма
  console.log('[3/4] Обновление SEO-тегов, медиа и (опционально) внедрение обработчика форм...');

  let altsRewritten = 0;
  if (content.images) {
    Object.entries(content.images).forEach(([imgKey, imgObj], idx) => {
      if (cfg.customImageReplacements && cfg.customImageReplacements[imgKey]) {
        imgObj.src = cfg.customImageReplacements[imgKey];
      }

      // Всегда сохраняем оригинальный alt (один раз) в _originalAlt — safety net.
      // Позволяет откатить переписанный alt или посмотреть, что было изначально.
      if (typeof imgObj.alt === 'string' && imgObj._originalAlt === undefined) {
        imgObj._originalAlt = imgObj.alt;
      }

      // alt переписываем ТОЛЬКО если явно разрешено в конфиге и не dict-only.
      // Раньше alt перезаписывался безусловно — это ломало оригинальные описания
      // (SEO-аудит, скринридеры) и не откатывалось.
      if (!dictOnlyMode && cfg.overwriteAlt === true) {
        imgObj.alt = `${cfg.brandName} — ${cfg.targetTheme} #${idx + 1}`;
        altsRewritten++;
      }
    });
  }
  if (altsRewritten > 0) {
    console.log(`   ✅ alt-атрибутов переписано: ${altsRewritten} (оригиналы сохранены в _originalAlt).`);
  } else if (!dictOnlyMode) {
    console.log('   ℹ️  alt-атрибуты сохранены (overwriteAlt=false). Оригиналы — в _originalAlt.');
  }

  if (content.videos && cfg.customVideoReplacements) {
    Object.entries(content.videos).forEach(([vidKey, vidObj]) => {
      if (cfg.customVideoReplacements[vidKey]) {
        vidObj.src = cfg.customVideoReplacements[vidKey];
      }
    });
  }

  let seoData = null;
  if (!dictOnlyMode && cfg.generateSEO) {
    seoData = await generateSEOWithLLM(cfg);
    content.seo = seoData;
  }

  // HTML трогаем только вне dict-only режима:
  // — SEO-теги: их нет, если seoData null (dict-only);
  // — форма: не инжектится, если !shouldInjectForms;
  // — а старые form-handler'ы из HTML удалять в dict-only не хочется —
  //   пользователь просил только словарную замену.
  let updatedHtmlCount = 0;
  if (dictOnlyMode) {
    console.log('   ℹ️  HTML не изменялся (режим --dict-only: обновляется только content.json).');
  } else {
    updatedHtmlCount = await injectSeoAndFormsToHtml(cfg, seoData, {
      skipForms: !shouldInjectForms
    });
    if (shouldInjectForms) {
      console.log(`   ✅ SEO-теги и логика форм внедрены в ${updatedHtmlCount} HTML-файлов.`);
    } else {
      console.log(`   ✅ SEO-теги внедрены в ${updatedHtmlCount} HTML-файлов (формы пропущены).`);
    }
  }

  // ШАГ 4: Запись content.json + фиксация снапшота
  console.log('[4/4] Сохранение обновленного content.json и проверка целостности...');
  await fs.writeFile(SITE_CONTENT_PATH, JSON.stringify(content, null, 2), 'utf-8');

  if (fsSync.existsSync(path.dirname(NEXT_CONTENT_PATH))) {
    const nextCopy = JSON.parse(JSON.stringify(content));
    if (nextCopy.images) {
      Object.values(nextCopy.images).forEach((img) => {
        if (img.src?.startsWith('./assets/')) img.src = img.src.replace('./assets/', '/assets/');
      });
    }
    await fs.writeFile(NEXT_CONTENT_PATH, JSON.stringify(nextCopy, null, 2), 'utf-8');
    console.log('   ✅ Синхронизировано с output/generated_nextjs_project/data/content.json');
  }

  try {
    execSync(`node src/utils/agent-guardian.js snapshot "Ребрендинг контента: ${cfg.brandName}"`, {
      stdio: 'ignore'
    });
  } catch {}

  console.log('\n🎉 ИИ-ребрендинг, генерация SEO и прошивка форм успешно завершены!');
  console.log('👉 Запусти npm start (или обнови вкладку http://localhost:3000), чтобы увидеть новый сайт с сохраненными эффектами!');
}

runContentRebrander().catch(console.error);