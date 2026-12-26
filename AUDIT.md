> **Статус:** блокер «выбор главного парсера» закрыт в `f303dd2`.
> Канонический парсер — `playwright-scraper.js`. `multi-page-scraper.js` удалён;
> `universal-parser.js` в репозитории отсутствует; `--depth`, `_meta.page`,
> `--no-video/--no-images/--no-fonts` поддержаны.

# **AUDIT.md**

Полный заключительный разбор Site Clone Agent

1\. Общая картина

Проект — автономный пайплайн клонирования сайтов с четырьмя независимыми подсистемами:



Парсинг (3 разных парсера)



Страж (Golden Master + snapshots + verify)



Ребрендинг (словарь + LLM + формы + SEO)



Генерация (статика и Next.js, два способа: детерминированный и через Vision-LLM)



Плюс локальный сервер с Click-to-Edit. Зависимости: 4 (axios, cheerio, dotenv, playwright), но dotenv фактически не используется. Требуется Node ≥ 20.18 (из-за cheerio 1.2.0 / playwright 1.64.1).



2\. Карта модулей и реальное состояние

Модуль	Роль	Состояние

playwright-scraper.js	«Главный» парсер (browser)	✅ Самый полный: shaders, choreography, splitText, networkCache, link rewriting, redirect stubs, bridge с MutationObserver

multi-page-scraper.js	Парсер через axios (без браузера)	⚠️ Работает только для SSR-сайтов; нет скриптов/анимаций/shaders; нет \_meta; дублирует link routing из playwright-scraper

universal-parser.js	«Универсальный» парсер (browser)	❌ Без link rewriting (ссылки ведут на оригинал); без pages-map/routing; без \_meta-секций (только general); гонка при загрузке фонов; использует приватное \_browser

agent-cli.js	Диспетчер	⚠️ Детектит только canvas/GSAP/THREE/WebGL; не видит Lenis/ScrollTrigger/WebGPU/CSS-driven; при mode 2 вызывает multi-page-scraper (без браузера) — плохо для анимированных сайтов

agent-guardian.js	Страж	⚠️ PROTECTED\_PATTERNS не блокирует, только логирует; не копирует assets/ в снапшоты; verify проверяет только index.html + content.json

content-rebrander.js	LLM-рерайт	⚠️ dotenv не импортирован; лимит длины в коде (1.65×) ≠ в промпте (1.35×); alt перезаписывается принудительно; dict-only всё равно инжектит формы; formWebhookUrl с <TOKEN> уходит в прод

static-builder.js	Прод-сборка	⚠️ Многострочный текст пишет через $el.text() (без <br>), а index.js — через .html() с <br>. Превью ≠ прод

index.js	Локальный сервер + Click-to-Edit	⚠️ getPagePaths() вычисляет per-page contentJsonPath, но не используется (плоская модель); принудительно прячет \[data-c8-experience-loader] — привязка к конкретному шаблону

code-synthesizer.js	DOM → JSX (детерминированно)	⚠️ Пишет в app/page.jsx и генерирует components/ScrollEffectsHandler.jsx. Конфликтует с llm-builder (оба пишут app/page.jsx)

llm-builder.js	DOM → JSX (через Vision-LLM)	⚠️ Ищет section\_NN.png — их никто не создаёт; фоллбэк на reference.png (viewport-скриншот!) для всех секций; max\_tokens: 4000 — обрезка больших секций; модель gemma-4-12b-vision, а в content-rebrander — gemma-4-12b-it

dom-cleaner.js	Очистка трекеров	⚠️ Широкие regex counter/segment (ложные срабатывания); el.attribs — приватное cheerio; в playwright-scraper обёрнут в safeCleanHtml (т.к. падает с «Unexpected type of selector»)

agent-content-bridge.js	Заглушка	📌 Присланный файл — пустой стаб (fetch content.json, ничего не делает). Реальные версии генерируются парсерами

3\. Критические расхождения (blocker)

B1. Три парсера → три несовместимых content.json

playwright-scraper → texts/images/videos/backgrounds/\_originalTexts/\_meta ✅ (полноценно)



universal-parser → \_meta с section: 'general' (бедно)



multi-page-scraper → без \_meta



content-rebrander.js использует \_meta\[key].tag и \_meta\[key].section для точного промпта → при парсинге через multi-page-scraper / universal-parser LLM получает меньше контекста → качество рерайта падает. Это не отражено ни в README, ни в pravilo.txt.



B2. universal-parser.js не переписывает <a href>

playwright-scraper и multi-page-scraper → пишут data-agent-orig-href, переписывают на ./page.html, создают pages-map.json + redirect-stubs + bridge с перехватом клика.



universal-parser → ничего из этого. Ссылки остаются на оригинальный домен. При локальном просмотре — уход на живой сайт.



zapusk.txt рекомендует именно universal-parser.js, но про отсутствие роутинга умалчивает.



static-builder в комментарии пишет «навигация переведена на нативные ссылки», но сам этого не делает — только удаляет bridge. Т.е. если парсили universal-parser, в dist/ ссылки будут на прод-сайт.



B3. static-builder vs index.js — разная обработка многострочных текстов

index.js:updateHtmlFromContent: $el.html(val.replace(/\\n/g, '<br>')) — сохраняет переносы



static-builder: $el.text(val) — схлопывает переносы



При npm run sync → превью с <br>, при npm run build:static → прод без <br>. Разные результаты у одного контента.



B4. Guardian «Firewall» не блокирует

README и pravilo.txt обещают «блокирует удаление защищённых скриптов». В коде:



js

if (isSiteClone \&\& isProtectedPath(relPath)) {

&#x20; console.log(`ℹ️ \[Guardian] Изменен системный файл: ${relPath}`);

}

Только логирование. Никакого chmod, unlink-защиты, вето на запись — нет. Защита существует только в маркетинге.



B5. assets/ не входит в снапшоты и Golden Master

copySiteWorkingFiles копирует только: корневые \*.html, \*.json, css/, js/.

Не копирует: assets/images/, assets/media/, assets/fonts/, specs/.



Следствие:



npm run rollback не откатит пользовательские медиа-замены (customImageReplacements, customVideoReplacements)



npm run reset-golden не вернёт оригинальные видео/картинки — только HTML/CSS/JS



Обещание «полностью восстанавливает исходное состояние сайта после парсинга без повторного скачивания» — не выполнено



B6. formWebhookUrl с <TOKEN> уезжает в прод

В rebrand-config.json:



json

"formWebhookUrl": "https://api.telegram.org/bot<TOKEN>/sendMessage"

В content-rebrander.js вставляется в каждый HTML как есть. Форма на проде будет падать в «Ошибка». Никакой валидации/предупреждения нет.



B7. llm-builder использует reference.png для всех секций

Код:



js

let targetImagePath = path.join(SITE\_DIR, `section\_${i}.png`);

if (!fsSync.existsSync(targetImagePath)) targetImagePath = path.join(SITE\_DIR, 'reference.png');

Ни один парсер не создаёт section\_NN.png (только reference.png, причём fullPage: false — viewport-скриншот). Vision-модель получает один и тот же (нерелевантный) скриншот для каждой секции → качество генерации JSX резко падает.



B8. code-synthesizer и llm-builder пишут в один и тот же app/page.jsx

code-synthesizer: Page содержит весь JSX «инлайн» из DOM-трансляции, ScrollEffectsHandler отдельно



llm-builder: Page содержит только импорты Section\_XX из components/sections/



Если запустить оба (generate:base → generate:llm), второй перезапишет page.jsx первого. Если наоборот — наоборот. Порядок не описан ни в README, ни в pravilo.txt. package.json держит их как отдельные команды, без указания «выбери одну».



4\. Архитектурные проблемы (major)

M1. Два конкурирующих «главных» потока

README + agent-cli: npm run agent → playwright-scraper (mode 1) или multi-page-scraper (mode 2)



zapusk.txt + реальное использование: node src/universal-parser.js <URL> --max-pages=15 --depth=1 напрямую



universal-parser.js не имеет npm-скрипта, не описан в README, но именно его советует zapusk.txt. package.json содержит extract:multi → multi-page-scraper, но не universal-parser. Это запутывает — какой парсер «правильный»?



M2. multi-page-scraper — без браузера, но им «рекомендует» пользоваться agent-cli

agent-cli.quickScan при internalPages > 10 || isEcommerce → mode 2 → multi-page-scraper (axios). Для SPA-сайтов (которых как раз много на Awwwards) это даст пустой HTML (JS не рендерится). При этом playwright-scraper сам умеет многостраничный обход (--pages=, --depth=, --max-pages=). Т.е. multi-page-scraper — избыточен и вреден для анимированных сайтов.



M3. content-rebrander — принудительная перезапись alt

js

imgObj.alt = `${cfg.brandName} — ${cfg.targetTheme} #${idx + 1}`;

Оригинальные alt (часто SEO-ценные и осмысленные) теряются. Для сайта с 30 картинками — 30 бессмысленных alt-ов. Не отключаемо флагом.



M4. content-rebrander: maxLengthDeviationRatio: 1.35 — фикция

В system prompt: «не превышать maxChars» (рассчитан от 1.35)



В коде после ответа: maxAllowed = Math.max(origLen + 15, origLen \* 1.65)



Обрезка только если origLen < 35



Т.е. длинные абзацы вообще не обрезаются, даже при превышении в 2×. Для коротких кнопок — мягче, чем обещано (+15 символов). keepLengthStrict: true в конфиге не работает как заявлено.



M5. dict-only — не «только словарь»

\--dict-only пропускает LLM-рерайт, но всё равно:



переписывает alt всех картинок (M3)



инжектит <script id="agent-form-handler"> (формы)



применяет customImageReplacements/customVideoReplacements



В pravilo.txt: «меняет бренды, телефоны, ссылки, картинки и видео строго по словарю без вызова ИИ». Про формы и alt — ни слова. Расхождение.



M6. LLM-модель захардкожена, но скрипт запуска — универсальный

content-rebrander.js: LLM\_MODEL = 'gemma-4-12b-it'



llm-builder.js: LLM\_MODEL = 'gemma-4-12b-vision'



start\_qwen.sh: find ... \*.gguf (без mmproj) — возьмёт первый попавшийся .gguf



Имя скрипта — qwen



Если в Z:\\Huggingface\\llama\_ai\\ лежат и qwen, и gemma — скрипт запустит случайную. Если llama-server игнорирует поле model — клиенты будут думать, что общаются с gemma, а получат qwen. Нет .env-инъекции LLM\_MODEL / LLM\_API\_URL (хотя dotenv — в зависимостях).



M7. agent-cli.quickScan — некорректная рекомендация

Не детектит: ScrollTrigger, Lenis, locomotive-scroll, WebGPU, CSS animation-timeline



Детектит: canvas, gsap, THREE, WebGL



Сайт с Lenis + ScrollTrigger (самый частый Awwwards-стек) → isHeavyAnimation: false → рекомендация «лёгкий режим». Пользователь получает неполный клон.



M8. agent-guardian.watch — спам истории

fs.watch (рекурсивно) + debounce 800ms + снапшот на каждое сохранение. Плюс content-rebrander сам делает execSync(snapshot) до и после. При работе npm run guard + npm run rebrand → лимит 50 шагов вытесняется за 1–2 итерации. Старые полезные шаги теряются.



M9. agent-guardian.verify — не проверяет многостраничные сайты

js

for (const relFile of \['index.html', 'content.json']) { ... }

Хардкод. При многостраничном клоне (about.html, catalog.html) — эти файлы не проверяются на целостность. validateFileIntegrity для .html кроме index.html тоже ничего не делает (нет ветки). Битый catalog.html пройдёт verify молча.



M10. agent-guardian: LAST\_AGENT\_ERROR.log перезаписывается

js

await fs.writeFile(AGENT\_ERROR\_LOG, errorMsg, 'utf-8');

writeFile, не appendFile. История ошибок теряется при каждом новом предупреждении. При отладке «что сломалось за сессию» — не восстановить.



M11. content-rebrander перезаписывает rebrand-config.json

js

if (cliThemeArg) {

&#x20; cfg.targetTheme = cliThemeArg;

&#x20; await fs.writeFile(CONFIG\_PATH, JSON.stringify(cfg, null, 2), 'utf-8');

}

Одноразовый запуск npm run rebrand -- "Другая тема" навсегда меняет конфиг на диске. Если нужен «эталонный» конфиг для воспроизводимости — потерян. Не задокументировано.



M12. dom-cleaner — широкие regex

/counter/i → может снести легитимный counter.js или счётчик-виджет. /segment/i → segment.io да, но и любой скрипт со словом segment. При клоне сайта с аналитикой — ок. При клоне сайта с формой-калькулятором под названием counter — потеря функционала.



M13. universal-parser: гонка при фонах

js

downloadAsset(bgUrl, ...).then((local) => {

&#x20; if (local) {

&#x20;   allContent.backgrounds\[key] = { src: local };

&#x20;   $el.attr('data-agent-bg', key);

&#x20; }

});

...

await new Promise(r => setTimeout(r, 1500));

Если загрузка > 1.5с — data-agent-bg не проставится до $.html(). Плюс запись в allContent.backgrounds может произойти после JSON.stringify(allContent) в main(). Фоны теряются молча.



M14. universal-parser и playwright-scraper — разное имя JS

universal-parser: js/00${i}\_s.js (i локальный → перезапись между страницами)



playwright-scraper: makeSafeFilename + globalJsIdx (глобальный счётчик → без коллизий) ✅



При многостраничном обходе через universal-parser — скрипты со 2-й страницы перезаписывают 1-ю. В прод (static-builder) уедут «последние» версии. Не воспроизводится для playwright-scraper.



5\. Мелкие наблюдения (minor)

package-lock: playwright 1.64.1 (не 1.48.x), cheerio 1.2.0, требует Node ≥ 20.18.



whatwg-encoding@3.1.1 помечен deprecated — на работу не влияет.



start\_qwen.sh прислан дважды — дубликат.



start\_qwen.sh vs README: разные профили (-c 256000 vs -c 8192, -fa on, -ctk q8\_0). README — устаревшая команда.



agent-cli: spawn без проверки существования multi-page-scraper.js.



agent-guardian: fs.watch recursive на Linux не поддерживается (на Windows — да; судя по taskkill //F, среда Windows/Git Bash).



code-synthesizer: nodeToJsx экранирует {} как \&#123; — работает, но страшно; React-JSX будет рендерить как текст.



llm-builder: extractCodeBlock ожидает ```jsx, но модель может вернуть ```javascript — regex покрывает, но не все варианты (```tsx, ```).



llm-builder: compressHtml режет path d до ... — может сломать иконки в SVG. Модель увидит битые SVG.



index.js: getPagePaths() вычисляет per-page contentJsonPath, но нигде не используется — мёртвая ветка.



content-rebrander: shouldRewriteText пропускает "OK", "№1" — ок; но не пропускает, скажем, "A" (1 символ) — пропустит. Фильтр < 2 — эмпирика.



static-builder: снимает фиксированный список data-agent-\* (8 штук). data-agent-ignored (если появится) — просочится. grep-контроль из zapusk.txt — внешний, не встроенный.



settings.json: .vscode/settings.json отключает CSS/HTML-валидацию — нормально для больших клонов, но в проекте нет .vscode/ явно (может, лежит там).



Скриншот: node\_modules существует — установка проводилась, но package-lock от playwright ^1.48.0 → 1.64.1 указывает на свежий npm install.



.clinerules упомянут в README и .env в зависимостях — файлов нет в присланном.



Нет unit-тестов, нет CI, нет linting.



agent-content-bridge.js прислан пустой (заглушка) — реальный генерируется парсерами; при ручной подмене его в js/ сломает routing.



output/site\_clone/content.json (пример) — не прислан, поэтому реальную структуру после парсинга не увидеть.



6\. Что реально работает, а что — обещание

Заявлено в README / pravilo.txt	Реальность

Firewall блокирует перезапись скриптов	❌ Только логирует

Rollback / reset-golden восстанавливает сайт полностью	❌ Без assets/

extract скачивает все видео без лимита 45 МБ	✅ Стриминг через axios responseType: 'stream' — лимита нет

agent — рекомендованный вход	⚠️ Ссылается на multi-page-scraper (без браузера) для многостраничных

universal-parser — «правильный» парсер (по zapusk.txt)	❌ Без link routing, без \_meta-секций, гонки при фонах

rebrand:dict — «строго по словарю»	❌ Плюс формы, плюс alt-перезапись

verify находит белый экран / пропавшие блоки	⚠️ Только для index.html

SplitText-защита	✅ Только в playwright-scraper (универсальный не детектит)

GSAP-параллакс переносится в Next.js	✅ ScrollEffectsHandler.jsx богат (parallax, mouse quickTo, horizontal pin, stacking, scrub-video)

Локальная LLM через llama-server	✅ Формат OpenAI API, но модель хардкод и dotenv не подключён

Формы → Telegram-вебхук	⚠️ <TOKEN> — плейсхолдер; форма сломается на проде

7\. Рекомендации (по приоритету)

Blocker — до продакшена

Определиться с «главным» парсером. Логично: playwright-scraper (browser, \_meta, link routing, splitText, shaders, choreography). multi-page-scraper → либо удалить, либо перенаправить agent-cli mode 2 на playwright-scraper --max-pages=…. universal-parser → либо удалить, либо добавить link routing + \_meta-секции.



Синхронизировать обработку многострочного текста в index.js и static-builder.js (единая функция updateHtmlFromContent, вынесенная в utils).



Guardian: копировать assets/ в снапшоты (или хотя бы в Golden Master).



Guardian: реальный Firewall — при попытке записи в защищённые файлы: fs.chmod на read-only, или отказать в watch-снапшоте, или rename в .bak. Логировать и не пропускать.



Guardian: verify — по всем \*.html из pages-manifest.json, а не хардкод index.html.



formWebhookUrl — валидация при старте content-rebrander: если содержит <TOKEN> или невалидный URL → предупреждение + опция --skip-forms.



llm-builder: либо генерировать section\_NN.png (через page.screenshot по секциям), либо явно указать в README, что vision-контекст — общий reference.png, и не использовать Vision-режим.



Major

.env: import 'dotenv/config' в content-rebrander, llm-builder, agent-guardian (для LLM\_API\_URL, LLM\_MODEL, FORM\_WEBHOOK\_URL).



LLM\_MODEL — вынести в rebrand-config.json или ENV; согласовать с start\_qwen.sh (передавать -m из конфига, а не искать find).



agent-cli.quickScan: добавить ScrollTrigger, Lenis, locomotive-scroll, WebGPU, animation-timeline; при isHeavyAnimation || internalPages > 10 → рекомендовать playwright-scraper --max-pages=N.



agent-guardian.watch: не делать снапшот на каждое сохранение; батчить (например, 5с тишины) или только для «значимых» файлов (content.json, index.html, \*.html).



content-rebrander: alt — только если cfg.overwriteAlt (или сохранять оригинал в \_originalAlt); dict-only — не инжектить формы, не менять alt; maxAllowed = 1.35× (как в промпте), а не 1.65×.



dom-cleaner: counter/segment — сузить до analytics|track|pixel в имени/контексте, не голым словом; el.attribs заменить на el.attrib (публичное поле cheerio).



code-synthesizer vs llm-builder: явно развести — generate:base (без LLM) и generate:llm (поверх базы, перезаписывает секции), или складывать в разные подпапки.



Minor

universal-parser: убрать page.context().\_browser; для фонов — await Promise.all вместо setTimeout(1500); имя JS — глобальный счётчик (как в playwright-scraper).



multi-page-scraper: либо пометить в README «только для статических SSR-сайтов», либо добавить browser-фоллбэк.



agent-guardian: appendFile для LAST\_AGENT\_ERROR.log; fs.watch — для Linux использовать chokidar или не рекурсивный.



static-builder: снимать все data-agent-\* через $('\*').each(... Object.keys(attrs).filter(k => k.startsWith('data-agent-')) ...) — а не фиксированный список.



agent-content-bridge.js в репо — либо удалить (генерируется), либо пометить .gitignore.



package.json: добавить "extract:universal": "node src/universal-parser.js" и "guard:back": "node src/utils/agent-guardian.js back".



settings.json — добавить в проект явно (.vscode/settings.json), чтобы воспроизводилось.



README: актуализировать — start\_qwen.sh (не старая команда), universal-parser, back, «Firewall» (реально — лог), multi-page routing, \_meta-требование для качественного ребренда.



8\. Итоговая оценка

Сильные стороны:



playwright-scraper.js — серьёзная инженерная работа: networkCache, дедуп ассетов, авто-закрытие CMP-баннеров, распознавание параллакса/горизонтального скролла/stacking/scrub-video, перехват GLSL/WGSL, \_meta с секциями для LLM, bridge с MutationObserver и splitText-rebuild, redirect-stubs для path-based URL. Это ядро, которое действительно стоит денег.



ScrollEffectsHandler.jsx — грамотный GSAP-движок (parallax + mouse quickTo + horizontal pin + stacking + scrub-video).



agent-guardian.js — продуманная идея «Машины времени» с шагами и Golden Master; rollback через currentStep без удаления истории — красиво.



Идея content.json + data-agent-\* + «запекания» в HTML — позволяет менять контент без пересборки и сохранять анимации.



Слабые стороны:



Три парсера, из которых один (playwright-scraper) на голову выше, но «рекомендованный» (universal) — урезан, а multi-page — вообще без браузера. Это архитектурная развилка, а не осознанное разделение.



Guardian не выполняет обещаний (Firewall, assets в снапшотах, verify всех страниц) — критично для доверия.



llm-builder сломан по Vision (нет section-скриншотов) — на выходе получится JSX по одному общему скриншоту.



content-rebrander — мягче, чем обещает, и с побочными эффектами (alt, формы в dict-only, перезапись конфига).



Нет .env, хардкод моделей и URL — конфигурация размазана по 4 файлам.



Документация (README, pravilo.txt) отстаёт от кода и в ряде мест противоречит ему.



Нет тестов — при такой сложности (3 парсера × 4 стадии) без них любое изменение ломает совместимость content.json (что уже видно по \_meta).



Оценка готовности:



Как личный инструмент для одного разработчика — работает, если запускать связку playwright-scraper → guard:init → rebrand:dict → sync → build:static и не трогать llm-builder / universal-parser. Основной сценарий «спарсил → поправил тексты → собрал статику» — рабочий.



Как продукт / для команды — не готов: архитектурная развилка парсеров, несоответствие обещаний Guardian, отсутствие .env и тестов, Vision-сборка нерабочая.



Максимальный потенциал — в playwright-scraper + ScrollEffectsHandler. Если убрать дубли, починить Guardian и Vision-скриншоты, добавить .env и единый content.json-контракт — получится сильный инструмент.



Одна фраза: Проект с сильным ядром (playwright-scraper + GSAP-движок) и слабой «периферией» (дублирующие парсеры, декларативный Guardian, нерабочий Vision-билдер, отстающая документация) — требует не переписывания, а консолидации: один парсер, один контракт content.json, честный Guardian, .env и тесты.



Create PDF Docs



