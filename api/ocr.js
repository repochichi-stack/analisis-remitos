export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method === "GET") {
    return res.status(200).json({ ok: true, endpoint: "/api/ocr" });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método no permitido" });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GEMINIAPIKEY;
  if (!apiKey) {
    return res.status(500).json({
      error: "Falta configurar GEMINI_API_KEY en Vercel",
    });
  }

  try {
    const { imageBase64, mimeType = "image/jpeg", pageNumber = 1 } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== "string") {
      return res.status(400).json({ error: "No llegó imageBase64 en la petición" });
    }

    const base64Clean = imageBase64.includes(",")
      ? imageBase64.split(",")[1]
      : imageBase64;

    const prompt = `Sos un lector de remitos de mercadería. Analizá la imagen de la Hoja ${pageNumber} y devolvé ÚNICAMENTE un JSON válido con esta estructura:
{"items":[{"code":"","rawText":"","qty":1}]}
Reglas:
- Extraé cada renglón de producto por separado, sin juntar líneas.
- Si la cantidad no se entiende o no figura clara, poné 1.
- No inventes renglones que no estén en la imagen.`;

    const model = "gemini-3.5-flash-lite";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Clean,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });

    const rawBody = await response.text();
    let parsedBody = {};
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return res.status(response.status || 502).json({
        error: `Gemini devolvió respuesta no JSON (HTTP ${response.status}): ${rawBody.slice(0, 180)}`,
      });
    }

    if (!response.ok) {
      return res.status(response.status).json({
        error: parsedBody?.error?.message || `Error de Gemini (HTTP ${response.status})`,
      });
    }

    const candidateText = parsedBody?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    let resultJson = {};
    try {
      resultJson = JSON.parse(candidateText);
    } catch {
      resultJson = JSON.parse(candidateText.replace(/```json|```/gi, "").trim() || "{}");
    }

    const items = Array.isArray(resultJson.items)
      ? resultJson.items.map((row) => ({
          code: row?.code ? String(row.code).trim() : "",
          rawText: row?.rawText ? String(row.rawText).trim() : "",
          qty: Number.isFinite(Number(row?.qty)) && Number(row.qty) > 0 ? Number(row.qty) : 1,
        }))
      : [];

    return res.status(200).json({ items });
  } catch (err) {
    return res.status(500).json({
      error: err?.message || "Error interno en /api/ocr",
    });
  }
}
