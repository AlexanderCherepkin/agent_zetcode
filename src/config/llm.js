import fsSync from 'node:fs';

let cached;

export function getLlmConfig() {
  if (cached) return cached;
  let cfg = {};
  try {
    const parsed = JSON.parse(fsSync.readFileSync('rebrand-config.json', 'utf-8'));
    if (parsed && typeof parsed === 'object') cfg = parsed;
  } catch { /* нет файла или битый — дефолты */ }
  const llm = (cfg.llm && typeof cfg.llm === 'object') ? cfg.llm : {};
  cached = {
    apiUrl: process.env.LLM_API_URL || llm.apiUrl || 'http://127.0.0.1:8080/v1/chat/completions',
    model:  process.env.LLM_MODEL   || llm.model  || 'gemma-4-12b-vision'
  };
  return cached;
}