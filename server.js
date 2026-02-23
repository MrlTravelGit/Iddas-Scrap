import express from "express";
import { chromium } from "playwright";

const app = express();
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const TOKEN = process.env.HEADLESS_EXTRACT_TOKEN || "";

function normalizeCpf(raw) {
  return String(raw || "").replace(/\D/g, "");
}

function extractPassengersFromText(text) {
  const out = [];
  // Pattern: NAME, dd/mm/yyyy, CPF xxx
  const r1 = /([A-ZÀ-ÿ][A-ZÀ-ÿ\s'.-]{3,}?)\s*,\s*(\d{2}\/\d{2}\/\d{4}).{0,80}?CPF\s*[:\s]*([\d.\-]{11,14})/gi;
  for (const m of text.matchAll(r1)) {
    const name = m[1].replace(/\s+/g, " ").trim();
    const birth = m[2];
    const cpf = normalizeCpf(m[3]);
    if (cpf.length === 11) out.push({ fullName: name, birthDate: birth, cpf });
  }

  // Pattern: NAME \n CPF: ... \n Nasc: ... (order can vary)
  const r2 = /([A-ZÀ-ÿ][A-ZÀ-ÿ\s'.-]{3,}?)\s+CPF\s*[:\s]*([\d.\-]{11,14})(?:.{0,120}?Nasc\s*[:\s]*([0-3]\d\/[0-1]\d\/\d{4}))?/gi;
  for (const m of text.matchAll(r2)) {
    const name = m[1].replace(/\s+/g, " ").trim();
    const cpf = normalizeCpf(m[2]);
    const birth = m[3] || undefined;
    if (cpf.length === 11) out.push({ fullName: name, birthDate: birth, cpf });
  }

  // Dedup by CPF, prefer longest name
  const map = new Map();
  for (const p of out) {
    const prev = map.get(p.cpf);
    if (!prev) map.set(p.cpf, p);
    else {
      const prevScore = (prev.fullName || "").split(/\s+/).length + (prev.birthDate ? 1 : 0);
      const curScore = (p.fullName || "").split(/\s+/).length + (p.birthDate ? 1 : 0);
      if (curScore > prevScore) map.set(p.cpf, p);
    }
  }
  return Array.from(map.values());
}

app.post("/extract", async (req, res) => {
  try {
    const auth = req.headers.authorization || "";
    if (!TOKEN || auth !== `Bearer ${TOKEN}`) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { url } = req.body || {};
    if (!url || typeof url !== "string") {
      return res.status(400).json({ success: false, error: "Missing url" });
    }

    const browser = await chromium.launch({ args: ["--no-sandbox"] });
    const page = await browser.newPage({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      locale: "pt-BR",
    });

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });

    // Wait for the passenger block to render if it exists
    await page.waitForTimeout(1200);

    const bodyText = await page.evaluate(() => document.body?.innerText || "");

    const passengers = extractPassengersFromText(bodyText);

    await browser.close();

    return res.json({
      success: true,
      data: {
        passengers,
      },
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: e?.message || "Unknown error" });
  }
});

app.get("/health", (req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`Headless scraper listening on :${PORT}`);
});
