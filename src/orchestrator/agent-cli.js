import { chromium } from 'playwright';
import { spawn } from 'child_process';
import readline from 'readline';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
const targetUrl = args.find(arg => !arg.startsWith('--'));
const flags = args.filter(arg => arg.startsWith('--'));

if (!targetUrl) {
  console.error('❌ Ошибка: Укажите URL для сканирования. Пример: npm run agent -- https://site.com');
  process.exit(1);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

async function quickScan(url) {
  console.log(`\n🔍 [Scanner] Быстрый анализ архитектуры сайта: ${url}...`);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForTimeout(2000);

    const analysis = await page.evaluate(() => {
      const hasCanvas = document.querySelectorAll('canvas').length > 0;
      const hasGsap = !!window.gsap || !!window.ScrollTrigger;
      const hasThree = !!window.THREE;
      const hasWebGL = hasCanvas && (
        !!document.createElement('canvas').getContext('webgl') ||
        !!document.createElement('canvas').getContext('webgl2')
      );

      const internalLinks = new Set();
      document.querySelectorAll('a[href]').forEach(a => {
        try {
          const u = new URL(a.href, window.location.origin);
          if (u.hostname === window.location.hostname) internalLinks.add(u.pathname);
        } catch {}
      });

      const textContent = document.body.innerText.toLowerCase();
      const isEcommerce = /cart|checkout|add to cart|корзина|оформить|купить|в корзину/.test(textContent);

      return {
        isHeavyAnimation: hasCanvas || hasGsap || hasThree || hasWebGL,
        internalPagesCount: internalLinks.size,
        isEcommerce
      };
    });

    return analysis;
  } catch (error) {
    console.warn('⚠️ Ошибка быстрого сканирования, продолжаем в ручном режиме.', error.message);
    return { isHeavyAnimation: false, internalPagesCount: 0, isEcommerce: false };
  } finally {
    await browser.close();
  }
}

function runScraper(scriptPath, extraFlags = []) {
  console.log(`\n🚀 Запуск модуля: ${path.basename(scriptPath)}`);
  const allFlags = [...flags, ...extraFlags];

  const child = spawn('node', [scriptPath, targetUrl, ...allFlags], {
    stdio: 'inherit',
    cwd: path.resolve(__dirname, '../../')
  });

  child.on('close', code => {
    console.log(`\n✅ Процесс завершен с кодом ${code}`);
    process.exit(code ?? 0);
  });
}

async function startDispatcher() {
  const analysis = await quickScan(targetUrl);

  console.log('\n📊 РЕЗУЛЬТАТЫ АНАЛИЗА:');
  console.log(`   • Сложные анимации (WebGL/GSAP): ${analysis.isHeavyAnimation ? '✅ Да' : '❌ Нет'}`);
  console.log(`   • Внутренних уникальных ссылок: ~${analysis.internalPagesCount}`);
  console.log(`   • Признаки E-commerce: ${analysis.isEcommerce ? '✅ Да' : '❌ Нет'}`);

  let recommendedMode = '1';
  let recommendationText = 'Глубокий одностраничный реверс-инжиниринг (идеально для лендингов с анимацией)';

  if (analysis.internalPagesCount > 10 || analysis.isEcommerce) {
    recommendedMode = '2';
    recommendationText = 'Многостраничный обход (playwright-scraper --max-pages=30 --depth=2)';
  }

  console.log(`\n💡 РЕКОМЕНДАЦИЯ СИСТЕМЫ: Выберите вариант [${recommendedMode}] - ${recommendationText}`);

  console.log('\nДоступные режимы:');
  console.log('  [1] Глубокий клон (Одиночная страница + GSAP/WebGL хореография)');
  console.log('  [2] Многостраничный обход (playwright-scraper, --max-pages=30, --depth=2)');

  rl.question('\nВведите номер режима (1 или 2): ', (answer) => {
    rl.close();
    const choice = answer.trim();

    if (choice === '1') {
      runScraper(path.resolve(__dirname, '../extractor/playwright-scraper.js'));
    } else if (choice === '2') {
      // mode 2 = playwright-scraper с увеличенным обходом.
      // Дефолты применяем только если пользователь не передал явно.
      const mode2Defaults = [];
      if (!flags.some(f => f.startsWith('--max-pages'))) mode2Defaults.push('--max-pages=30');
      if (!flags.some(f => f.startsWith('--depth')))     mode2Defaults.push('--depth=2');

      if (flags.includes('--single')) {
        console.warn('⚠️ --single конфликтует с mode 2: playwright-scraper обойдёт 1 страницу.');
      }

      runScraper(path.resolve(__dirname, '../extractor/playwright-scraper.js'), mode2Defaults);
    } else {
      console.log('❌ Неверный ввод. Запуск отменен.');
      process.exit(1);
    }
  });
}

startDispatcher();