import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { updateHtmlFromContent } from './update-html-from-content.js';

const SITE_DIR = path.resolve('output', 'site_clone');
const DIST_DIR = path.resolve('output', 'dist');

async function buildStaticProduction() {
  console.log('\n🚀 =============================================================');
  console.log('🚀 СБОРКА ПРОДАКШЕН-ВЕРСИИ САЙТА (STATIC BUILDER)');
  console.log('🚀 Вшивание content.json в HTML, очистка служебных меток data-agent-*');
  console.log('🚀 =============================================================\n');

  if (!fsSync.existsSync(SITE_DIR)) {
    console.error('❌ Папка output/site_clone не найдена! Сначала выполните: npm run extract <URL>');
    return;
  }

  // 1. Очищаем и создаем папку output/dist/
  console.log('[1/4] Подготовка папки output/dist/...');
  await fs.rm(DIST_DIR, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(DIST_DIR, { recursive: true });

  // 2. Читаем глобальную базу данных content.json
  console.log('[2/4] Чтение актуальной базы данных content.json...');
  const jsonPath = path.join(SITE_DIR, 'content.json');

  if (!fsSync.existsSync(jsonPath)) {
    console.error('❌ Отсутствует content.json в папке site_clone.');
    return;
  }

  const contentData = JSON.parse(await fs.readFile(jsonPath, 'utf-8'));

  // Получаем список всех HTML файлов в плоской структуре
  const allFiles = await fs.readdir(SITE_DIR);
  const htmlFiles = allFiles.filter(file => file.endsWith('.html') && file !== 'raw_template.html');

  if (htmlFiles.length === 0) {
    console.warn('⚠️ В папке site_clone не найдено HTML-файлов для сборки.');
  }

  // 3. Обрабатываем каждый HTML файл (единая функция из utils)
  console.log(`[3/4] Вшивание данных и очистка разметки (${htmlFiles.length} HTML файлов)...`);

  for (const htmlFile of htmlFiles) {
    const htmlPath = path.join(SITE_DIR, htmlFile);
    const htmlContent = await fs.readFile(htmlPath, 'utf-8');

    const cleaned = updateHtmlFromContent(htmlContent, contentData, {
      stripAgentAttrs: true,
      removeBridgeScript: true
    });

    await fs.writeFile(path.join(DIST_DIR, htmlFile), cleaned, 'utf-8');
    console.log(`   ✅ Обработан и сохранен: ${htmlFile}`);
  }

  // 4. Копируем папки assets/, css/ и нужные js/ в output/dist/
  console.log('[4/4] Копирование ассетов (assets/, css/, js/) в production-папку...');

  for (const folderName of ['assets', 'css', 'js']) {
    const srcPath = path.join(SITE_DIR, folderName);
    const destPath = path.join(DIST_DIR, folderName);
    if (fsSync.existsSync(srcPath)) {
      await fs.cp(srcPath, destPath, { recursive: true, force: true });
    }
  }

  // Удаляем bridge-скрипт из папки js/ в продакшене, если он там остался
  const distBridgeJs = path.join(DIST_DIR, 'js', 'agent-content-bridge.js');
  if (fsSync.existsSync(distBridgeJs)) {
    await fs.rm(distBridgeJs).catch(() => {});
  }

  console.log('\n✅ СБОРКА УСПЕШНО ЗАВЕРШЕНА!');
  console.log(`📦 Готовый к деплою многостраничный сайт лежит в папке: output/dist/`);
  console.log(`👉 Все тексты вшиты, служебные атрибуты удалены, навигация переведена на нативные ссылки.\n`);
}

buildStaticProduction().catch(console.error);