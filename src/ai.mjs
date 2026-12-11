// Pick the best small local model this PC can run comfortably, and the free cloud options.
// Pure; shared by the assistant panel and tests/logic.test.js.

// Download sizes from registry.ollama.ai (checked 2026-12-06). Capped at 8b: small but capable.
export const LOCAL_MODELS = [
  { tag: 'qwen3:0.6b', sizeGb: 0.52, label: 'Qwen3 0.6B', note: 'Tiny. Simple questions only.' },
  { tag: 'qwen3:1.7b', sizeGb: 1.36, label: 'Qwen3 1.7B', note: 'Light. Fine for basic help.' },
  { tag: 'qwen3:4b', sizeGb: 2.5, label: 'Qwen3 4B', note: 'Good all-rounder for most PCs.' },
  { tag: 'qwen3:8b', sizeGb: 5.23, label: 'Qwen3 8B', note: 'Smartest small model; wants a decent GPU or 32 GB RAM.' }
]

// Memory a model may use: the graphics card's VRAM, or about 40% of RAM (the rest stays free for you).
export function recommendModel({ ramGb = 0, vramGb = 0 }) {
  const budget = Math.max(vramGb, ramGb * 0.4)
  const fits = LOCAL_MODELS.filter((m) => m.sizeGb * 1.5 <= budget)
  const pick = fits[fits.length - 1] || LOCAL_MODELS[0]
  const where = vramGb >= ramGb * 0.4 && vramGb > 0 ? `${Math.round(vramGb)} GB of video memory` : `${Math.round(ramGb)} GB of RAM`
  return { ...pick, budgetGb: Math.round(budget * 10) / 10, why: `Fits comfortably in your ${where}.`, tooSmall: !fits.length }
}

// Free cloud models (OpenAI-compatible). Free account + free API key, no card.
export const CLOUD = [
  { id: 'openrouter', name: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1/chat/completions', keyUrl: 'https://openrouter.ai/keys', note: 'Many free models (names ending in “:free”).', freeFilter: (id) => id.endsWith(':free') },
  { id: 'groq', name: 'Groq', endpoint: 'https://api.groq.com/openai/v1/chat/completions', keyUrl: 'https://console.groq.com/keys', note: 'Very fast. Free tier with daily limits.' },
  { id: 'gemini', name: 'Google Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', keyUrl: 'https://aistudio.google.com/apikey', note: 'Free tier from Google AI Studio.' }
]
