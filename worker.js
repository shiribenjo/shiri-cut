// שרת קטן לאפליקציה: מגיש את הקבצים, ומעביר תמונות ל-Gemini עם המפתח הסודי (GEMINI_KEY)
const MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

const PROMPTS = {
  label: `This photo shows a food product's nutrition facts label (usually Hebrew, from Israel).
Read the label and return ONLY JSON in this exact shape:
{"name": string, "per100": {"kcal": number, "protein": number, "carbs": number, "fat": number}, "serving": {"grams": number|null, "label": string|null}}
- "name": the product name in Hebrew if visible, otherwise a short Hebrew description.
- Values are per 100 g or 100 ml (the "ל-100 גרם" column). If energy is only in kJ, convert to kcal (divide by 4.184).
- "serving": the serving size if printed ("מנה"), else nulls.
- Use null for anything unreadable. No text outside the JSON.`,
  food: `Give typical nutrition values for this food or dish as commonly eaten in Israel: "{T}".
Return ONLY JSON in this exact shape:
{"name": string, "unit": string, "grams": number, "kcal": number, "protein": number, "carbs": number, "fat": number}
- "name": the Hebrew name. "unit": ONE typical Hebrew household serving (e.g. "פלפל בינוני", "כוס", "פרוסה", "מנה").
- Values are for that ONE serving. Be realistic. No text outside the JSON.`,
  meal: `This photo shows a meal or food. Identify each separate food item and estimate a realistic portion size.
Return ONLY JSON in this exact shape:
{"items": [{"name": string, "amount": string, "grams": number, "kcal": number, "protein": number, "carbs": number, "fat": number}]}
- "name": short Hebrew name. "amount": Hebrew household amount (e.g. "כוס", "2 פרוסות", "נתח בגודל כף יד").
- Nutrition values are for the estimated portion, not per 100 g. Be realistic, not optimistic.
- If there is no food in the photo return {"items": []}. No text outside the JSON.`
};

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function ai(request, env) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: 'origin' }, 403);
  if (!env.GEMINI_KEY) return json({ error: 'nokey' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  const kind = body && body.kind;
  const image = body && body.image;
  let parts;
  if (kind === 'food') {
    const text = String((body && body.text) || '').replace(/["\n\r]/g, ' ').trim().slice(0, 80);
    if (!text) return json({ error: 'bad' }, 400);
    parts = [{ text: PROMPTS.food.replace('{T}', text) }];
  } else {
    if (!PROMPTS[kind] || typeof image !== 'string' || image.length > 4_000_000) return json({ error: 'bad' }, 400);
    parts = [{ text: PROMPTS[kind] }, { inline_data: { mime_type: 'image/jpeg', data: image } }];
  }
  const payload = {
    contents: [{ parts }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
  };
  let last = 'fail';
  for (const model of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY }, body: JSON.stringify(payload)
    });
    if (!r.ok) { last = r.status === 429 ? 'busy' : r.status === 400 || r.status === 403 ? 'key' : 'fail'; if (r.status === 400 || r.status === 403) break; continue; }
    const j = await r.json();
    const text = j?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    try { return json({ ok: true, data: JSON.parse(text.replace(/^```(?:json)?|```$/g, '').trim()) }); }
    catch { last = 'parse'; }
  }
  return json({ error: last }, 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/ai') {
      try { return await ai(request, env); } catch { return json({ error: 'fail' }, 500); }
    }
    return env.ASSETS.fetch(request);
  }
};
