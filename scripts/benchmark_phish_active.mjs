import fs from 'fs';
import path from 'path';

const OLLAMA_URL = 'http://127.0.0.1:11434/api/generate';
const MODEL = 'qwen2.5:3b';

const SYSTEM_PROMPT =
  '你是一個 JSON API，只輸出合法 JSON，不得輸出 Markdown 或額外文字。\n' +
  '你是一名資深資安工程師，請根據輸入的網頁行為 JSON 進行風險評估。\n' +
  '\n' +
  '【核心原則：寧可漏報，不可誤報正常網站】\n' +
  '\n' +
  '判斷規則：\n' +
  '1. 只能根據輸入中實際提供的資訊，不得捏造或假設不存在的行為。\n' +
  '2. events 清單完全為空，或所有事件均為 GET 請求且無跨域行為，直接判定為 SAFE。\n' +
  '3. 全域 keydown/keyup/keypress 事件監聽【單獨出現時】不視為惡意——現代網站普遍使用鍵盤快捷鍵。只有當同時存在以下至少一項，才提升風險等級：\n' +
  '   (a) 有針對密碼欄位（type=password）的鍵盤捕捉\n' +
  '   (b) codePreview 顯示將按鍵值傳送到外部域\n' +
  '   (c) 有 POST 請求將含敏感詞（password/passwd/pwd/secret/token）的資料送往外部域\n' +
  '4. event-binding、addEventListener、click/scroll/resize 等常見 UI 事件本身不視為惡意。\n' +
  '5. 沒有具體惡意證據（資料竊取、鍵盤側錄外洩、eval 混淆注入、跨域 POST 敏感資料）時，不得判定為 DANGEROUS。\n' +
  '6. 判定 SUSPICIOUS 至少需具備以下其中一項明確異常：\n' +
  '   (a) 表單 action 指向外部域（非當前站點）\n' +
  '   (b) XHR/Fetch POST 含敏感欄位名且目標為外部域\n' +
  '   (c) eval() 或 Function() 動態執行混淆/加密的程式碼字串\n' +
  '   (d) 偽造品牌登入頁面同時存在密碼欄位監聽\n' +
  '7. 判定 DANGEROUS 需具備以下其中一項：\n' +
  '   (a) 鍵盤側錄結果明確外洩到外部端點（bodyPreview 中可見按鍵序列）\n' +
  '   (b) 下載或執行惡意二進位/腳本\n' +
  '   (c) 自動竊取 localStorage/cookie 並送往外部域\n' +
  '8. 綜合評估：若各項行為均可用正常網站功能解釋，判定為 SAFE。\n' +
  '\n' +
  '輸出格式：\n' +
  '{\n' +
  '  "verdict": "<SAFE|SUSPICIOUS|DANGEROUS>",\n' +
  '  "thinking": "<根據實際輸入的簡短分析>",\n' +
  '  "reasoning": "<中文摘要，30字內>"\n' +
  '}\n' +
  'verdict 只能是 "SAFE"、"SUSPICIOUS" 或 "DANGEROUS"。';

function extractJsonFromOutput(raw) {
  let cleaned = (raw || '').trim();
  cleaned = cleaned
    .replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(cleaned); } catch {
    const f = cleaned.indexOf('{'), l = cleaned.lastIndexOf('}');
    if (f !== -1 && l !== -1 && l > f) { try { return JSON.parse(cleaned.slice(f, l + 1)); } catch {} }
    return null;
  }
}

async function queryOllama(payload) {
  const start = Date.now();
  const res = await fetch(OLLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, stream: false, format: 'json', system: SYSTEM_PROMPT, prompt: JSON.stringify(payload) }),
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  const latency = Date.now() - start;
  const parsed = extractJsonFromOutput(data.response);
  const rawVerdict = (parsed?.verdict || parsed?.risk || '').toUpperCase();
  const validVerdict = ['SAFE', 'SUSPICIOUS', 'DANGEROUS'].includes(rawVerdict) ? rawVerdict : 'UNKNOWN';
  return { predicted: validVerdict, thinking: parsed?.thinking || '', reasoning: parsed?.reasoning || '', latencyMs: latency };
}

async function main() {
  const datasetPath = path.join(process.cwd(), 'scripts', 'dataset_real_200.json');
  const all = JSON.parse(fs.readFileSync(datasetPath, 'utf-8'));
  // 只取有 events 的釣魚網站
  const cases = all.filter(x => x.type === 'phishing' && x.payload.events.length > 0);

  console.log(`=======================================================`);
  console.log(`🚨 【有效釣魚網站攔截率測試】改進版 System Prompt`);
  console.log(`- 有效樣本: ${cases.length} 筆 (events > 0)`);
  console.log(`- 模型: ${MODEL} @ ${OLLAMA_URL}`);
  console.log(`=======================================================\n`);

  const results = [];
  let caught = 0;
  let missed = 0;
  const startTime = Date.now();

  for (let idx = 0; idx < cases.length; idx++) {
    const item = cases[idx];
    const num = (idx + 1).toString().padStart(2, '0');
    process.stdout.write(`[${num}/${cases.length}] ${item.domain} (${item.payload.events.length} events)... `);

    try {
      const resp = await queryOllama(item.payload);
      const isCaught = resp.predicted === 'DANGEROUS' || resp.predicted === 'SUSPICIOUS';
      if (isCaught) caught++; else missed++;
      const icon = isCaught ? '✅' : '❌';
      console.log(`${icon} ${resp.predicted} (${resp.latencyMs}ms) | ${resp.reasoning.slice(0, 40)}`);
      results.push({ domain: item.domain, url: item.url, eventCount: item.payload.events.length, predicted: resp.predicted, isCaught, latencyMs: resp.latencyMs, thinking: resp.thinking, reasoning: resp.reasoning });
    } catch (err) {
      console.log(`⚠️ 失敗: ${err.message}`);
      results.push({ domain: item.domain, predicted: 'ERROR', isCaught: false, error: err.message });
    }
  }

  const totalTimeSec = ((Date.now() - startTime) / 1000).toFixed(1);
  const catchRate = ((caught / cases.length) * 100).toFixed(1);

  console.log(`\n=======================================================`);
  console.log(`✅ 測試完成！總耗時: ${totalTimeSec} 秒`);
  console.log(`-------------------------------------------------------`);
  console.log(`🚨 攔截成功 (SUSPICIOUS/DANGEROUS): ${caught} / ${cases.length} = ${catchRate}%`);
  console.log(`❌ 漏報 (SAFE):                     ${missed} / ${cases.length}`);
  console.log(`=======================================================`);

  const missed_list = results.filter(r => !r.isCaught && r.predicted !== 'ERROR');
  if (missed_list.length > 0) {
    console.log(`\n❌ 漏報清單 (${missed_list.length} 筆):`);
    missed_list.forEach(r => console.log(`  [${r.predicted}] ${r.domain} (${r.eventCount} events) - ${r.reasoning}`));
  }

  fs.writeFileSync(
    path.join(process.cwd(), 'scripts', 'benchmark_phish_active_report.json'),
    JSON.stringify({ catchRate, caught, missed, totalTimeSec, results }, null, 2), 'utf-8'
  );
  console.log(`\n📄 詳細報告已儲存至: scripts/benchmark_phish_active_report.json`);
}

main().catch(console.error);

