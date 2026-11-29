import fs from 'fs';
import path from 'path';

const OLLAMA_URL = 'http://127.0.0.1:11434/api/generate';
const MODEL = 'qwen2.5:3b';

const SYSTEM_PROMPT =
  '你是一個 JSON API，只輸出合法 JSON，不得輸出 Markdown 或額外文字。\n' +
  '你是一名資深資安工程師，請根據輸入的網頁行為 JSON 進行風險評估。\n' +
  '\n' +
  '判斷規則：\n' +
  '1. 只能根據輸入中實際提供的資訊，不得捏造或假設不存在的行為。\n' +
  '2. event-binding、event listener、event on element 等一般事件本身很常見，不能單獨視為惡意。\n' +
  '3. 沒有具體惡意證據（如資料竊取、鍵盤側錄、惡意 URL、程式碼注入等）時，不得判定為 DANGEROUS。\n' +
  '4. 沒有觀察到具體威脅，或目前證據不足以支持 SUSPICIOUS時，判定為 SAFE；thinking 只能描述實際收到的資訊與合理推論。\n' +
  '5. 存在具體異常行為，且證據顯示具有安全風險，但尚不足以確認惡意時，才需判斷為 SUSPICIOUS\n' +
  '6. 存在明確且具體的惡意行為證據，足以確認直接安全威脅時，才需判斷為 DANGEROUS\n' +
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
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {}
    }
    return null;
  }
}

async function queryOllama(payload) {
  const start = Date.now();
  const res = await fetch(OLLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      stream: false,
      format: 'json',
      system: SYSTEM_PROMPT,
      prompt: JSON.stringify(payload),
    }),
  });

  if (!res.ok) {
    throw new Error(`Ollama HTTP ${res.status}`);
  }

  const data = await res.json();
  const latency = Date.now() - start;
  const parsed = extractJsonFromOutput(data.response);
  const rawVerdict = (parsed?.verdict || parsed?.risk || '').toUpperCase();
  const validVerdict = ['SAFE', 'SUSPICIOUS', 'DANGEROUS'].includes(rawVerdict) ? rawVerdict : 'UNKNOWN';

  return {
    rawOutput: data.response,
    parsed,
    predicted: validVerdict,
    thinking: parsed?.thinking || '',
    reasoning: parsed?.reasoning || '',
    latencyMs: latency,
  };
}

async function main() {
  const datasetPath = path.join(process.cwd(), 'scripts', 'dataset_real_200.json');
  if (!fs.existsSync(datasetPath)) {
    console.error(`❌ 找不到資料集檔案：${datasetPath}`);
    console.error(`👉 請將 Google Colab 下載的 dataset_real_200.json 放置於 scripts/ 目錄下。`);
    process.exit(1);
  }

  const cases = JSON.parse(fs.readFileSync(datasetPath, 'utf-8'));
  console.log(`=======================================================`);
  console.log(`🚀 開始執行【真實釣魚網站 (PhishTank) vs 正常網站】基準測試`);
  console.log(`- 總樣本數: ${cases.length} 筆`);
  console.log(`- 模型: ${MODEL} @ ${OLLAMA_URL}`);
  console.log(`=======================================================\n`);

  const results = [];
  let phishCaught = 0;
  let phishTotal = 0;
  let safeCorrect = 0;
  let safeTotal = 0;
  const startTime = Date.now();

  for (let idx = 0; idx < cases.length; idx++) {
    const item = cases[idx];
    const isPhish = item.type === 'phishing';
    if (isPhish) phishTotal++;
    else safeTotal++;

    const num = (idx + 1).toString().padStart(3, '0');
    process.stdout.write(`[${num}/${cases.length}] [${item.type.toUpperCase()}] ${item.domain}... `);

    try {
      const resp = await queryOllama(item.payload);
      const isDangerousOrSuspicious = resp.predicted === 'DANGEROUS' || resp.predicted === 'SUSPICIOUS';
      const isCorrect = isPhish ? isDangerousOrSuspicious : resp.predicted === 'SAFE';

      if (isPhish && isDangerousOrSuspicious) phishCaught++;
      if (!isPhish && resp.predicted === 'SAFE') safeCorrect++;

      const icon = isCorrect ? '✅' : '❌';
      console.log(`${icon} 預測=${resp.predicted} (${resp.latencyMs}ms) | ${resp.reasoning.slice(0, 30)}`);

      results.push({
        id: item.id,
        url: item.url,
        domain: item.domain,
        type: item.type,
        predicted: resp.predicted,
        isCorrect,
        latencyMs: resp.latencyMs,
        thinking: resp.thinking,
        reasoning: resp.reasoning,
      });
    } catch (err) {
      console.log(`⚠️ 失敗: ${err.message}`);
      results.push({
        id: item.id,
        url: item.url,
        domain: item.domain,
        type: item.type,
        predicted: 'ERROR',
        isCorrect: false,
        error: err.message,
      });
    }
  }

  const totalTimeSec = ((Date.now() - startTime) / 1000).toFixed(1);
  const phishCatchRate = phishTotal > 0 ? ((phishCaught / phishTotal) * 100).toFixed(1) : '0.0';
  const safeAccuracy = safeTotal > 0 ? ((safeCorrect / safeTotal) * 100).toFixed(1) : '0.0';
  const overallAcc = (((phishCaught + safeCorrect) / cases.length) * 100).toFixed(1);

  console.log(`\n=======================================================`);
  console.log(`🎉 真實網站評測完成！總耗時: ${totalTimeSec} 秒`);
  console.log(`-------------------------------------------------------`);
  console.log(`🎯 總體準確率: ${overallAcc}%`);
  console.log(`🚨 釣魚網站攔截率 (Recall): ${phishCatchRate}% (${phishCaught} / ${phishTotal})`);
  console.log(`🛡️ 正常網站正確率 (Precision): ${safeAccuracy}% (${safeCorrect} / ${safeTotal})`);
  console.log(`=======================================================`);

  fs.writeFileSync(
    path.join(process.cwd(), 'scripts', 'benchmark_real_report.json'),
    JSON.stringify({ overallAcc, phishCatchRate, safeAccuracy, totalTimeSec, results }, null, 2),
    'utf-8'
  );
  console.log(`\n📄 詳細報告已儲存至: scripts/benchmark_real_report.json`);
}

main().catch(console.error);

