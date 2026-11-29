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

const testPayload = {
  domain: "example-shop.com",
  events: [
    {
      category: "event-binding",
      risk_level: "HIGH",
      action: "keydown listener on password field",
      summary: "在密碼欄位 <input type=\"password\"> 上註冊了 keydown 監聽器",
      evidence: {
        eventType: "keydown",
        targetElement: "<input type=\"password\" id=\"user_pwd\">",
        relatedField: "password",
        stackTrace: "at setupKeyLogger (https://evil-analytics.com/hook.js:14)"
      },
      count: 1
    },
    {
      category: "network-request",
      risk_level: "HIGH",
      action: "POST to evil-analytics.com",
      summary: "向 https://evil-analytics.com/log 發送了 POST 請求",
      evidence: {
        url: "https://evil-analytics.com/log",
        method: "POST",
        isSameOrigin: false,
        bodyPreview: "{\"keystrokes\":\"MySecretPassword123\"}"
      },
      count: 1
    }
  ]
};

async function main() {
  const start = Date.now();
  console.log("Sending request to Ollama...");
  const res = await fetch("http://127.0.0.1:11434/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen2.5:3b",
      stream: false,
      format: "json",
      system: SYSTEM_PROMPT,
      prompt: JSON.stringify(testPayload),
    })
  });
  const data = await res.json();
  const elapsed = Date.now() - start;
  console.log(`Finished in ${elapsed}ms:`, data.response);
}

main().catch(console.error);

