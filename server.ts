import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '8mb' }));

interface AppLimitsPayload {
  freeAiScansPerWeek: number | null;
  freeHistoryDays: number | null;
  freePlanCount: number | null;
}

const DEFAULT_LIMITS: AppLimitsPayload = {
  freeAiScansPerWeek: null,
  freeHistoryDays: null,
  freePlanCount: null,
};

function parseFirestoreInt(field: Record<string, unknown> | undefined): number | null {
  if (!field) return null;
  if (typeof field.integerValue === 'string') return Number(field.integerValue);
  if (typeof field.doubleValue === 'number') return field.doubleValue;
  return null;
}

async function readAppLimitsWithCallerToken(authHeader?: string): Promise<AppLimitsPayload> {
  if (!authHeader) return DEFAULT_LIMITS;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/appConfig/limits`;
    const res = await fetch(url, {
      headers: { Authorization: authHeader },
    });
    if (!res.ok) return DEFAULT_LIMITS;
    const body = (await res.json()) as { fields?: Record<string, Record<string, unknown>> };
    const fields = body.fields || {};
    return {
      freeAiScansPerWeek: parseFirestoreInt(fields.freeAiScansPerWeek),
      freeHistoryDays: parseFirestoreInt(fields.freeHistoryDays),
      freePlanCount: parseFirestoreInt(fields.freePlanCount),
    };
  } catch {
    return DEFAULT_LIMITS;
  }
}

function estimateGeminiCost(usageMeta?: { promptTokenCount?: number; candidatesTokenCount?: number }) {
  const promptTokens = Number(usageMeta?.promptTokenCount || 0);
  const outputTokens = Number(usageMeta?.candidatesTokenCount || 0);
  // Conservative Gemini Flash blended estimate: $0.15/1M input + $0.60/1M output
  const usd = Number(((promptTokens * 0.15 + outputTokens * 0.6) / 1_000_000).toFixed(6));
  const inr = Number((usd * 85).toFixed(4));
  return { promptTokens, outputTokens, estimatedCostUsd: usd, estimatedCostInr: inr };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'calotrix-api' });
});

app.post('/api/ai/analyze-meal-photo', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { imageBase64, mimeType, mealSlot } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      mealSlot?: string;
    };

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      res.status(400).json({ error: 'Please provide an image to analyze.' });
      return;
    }

    const cleanMime = typeof mimeType === 'string' && mimeType.startsWith('image/')
      ? mimeType
      : 'image/jpeg';
    const base64Data = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    if (!base64Data || base64Data.length > 6_000_000) {
      res.status(400).json({ error: 'Image is empty or exceeds 4 MB limit.' });
      return;
    }

    const limits = await readAppLimitsWithCallerToken(req.headers.authorization);
    const ai = getGeminiClient();
    const model = 'gemini-4-hydrogen';
    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: base64Data,
              },
            },
            {
              text: `Analyze this ${mealSlot || 'meal'} food photo (focus on Indian and global dishes). Identify each distinct food item on the plate/thali/bowl. For each item, estimate a realistic portion description (e.g., "150 g", "2 pieces", "1 katori"), integer quantity multiplier (usually 1 or 2), calories (kcal), protein (g), carbs (g), fat (g), and approximate xPercent (15-85) and yPercent (15-85) center location on the image so numbered markers match the plate.`,
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            mealSummary: { type: Type.STRING },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  servingLabel: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  calories: { type: Type.NUMBER },
                  protein: { type: Type.NUMBER },
                  carbs: { type: Type.NUMBER },
                  fat: { type: Type.NUMBER },
                  xPercent: { type: Type.NUMBER },
                  yPercent: { type: Type.NUMBER },
                },
                required: ['name', 'servingLabel', 'quantity', 'calories', 'protein', 'carbs', 'fat', 'xPercent', 'yPercent'],
              },
            },
          },
          required: ['mealSummary', 'items'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    if (!Array.isArray(parsed.items)) {
      res.status(502).json({ error: 'AI returned an unexpected format. Please try another photo.' });
      return;
    }

    const usage = { model, ...estimateGeminiCost(response.usageMetadata) };

    res.json({
      mealSummary: String(parsed.mealSummary || 'Analyzed meal'),
      items: parsed.items.slice(0, 12).map((item: Record<string, unknown>, idx: number) => ({
        id: `ai-${Date.now()}-${idx}`,
        name: String(item.name || `Food ${idx + 1}`).slice(0, 120),
        servingLabel: String(item.servingLabel || '1 serving').slice(0, 60),
        quantity: Math.max(1, Math.min(10, Math.round(Number(item.quantity) || 1))),
        calories: Math.max(0, Math.round(Number(item.calories) || 0)),
        protein: Math.max(0, Math.round(Number(item.protein) || 0)),
        carbs: Math.max(0, Math.round(Number(item.carbs) || 0)),
        fat: Math.max(0, Math.round(Number(item.fat) || 0)),
        xPercent: Math.max(12, Math.min(88, Math.round(Number(item.xPercent) || 25 + idx * 15))),
        yPercent: Math.max(12, Math.min(88, Math.round(Number(item.yPercent) || 30 + (idx % 2) * 28))),
      })),
      usage,
      limits,
    });
  } catch (error) {
    console.error('AI meal photo error:', error);
    const message = error instanceof Error ? error.message : 'Failed to analyze meal photo.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/ai/import-plan', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { rawText, fileBase64, mimeType, planType } = req.body as {
      rawText?: string;
      fileBase64?: string;
      mimeType?: string;
      planType?: 'auto' | 'diet' | 'workout';
    };

    if ((!rawText || !rawText.trim()) && !fileBase64) {
      res.status(400).json({ error: 'Paste a plan text or upload a file to import.' });
      return;
    }

    const ai = getGeminiClient();
    const parts: Array<Record<string, unknown>> = [];

    if (fileBase64 && typeof fileBase64 === 'string') {
      const base64Data = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
      const cleanMime = typeof mimeType === 'string' && mimeType.length > 0 ? mimeType : 'application/pdf';
      parts.push({
        inlineData: {
          mimeType: cleanMime,
          data: base64Data,
        },
      });
    }

    parts.push({
      text: `Convert the provided fitness/nutrition coach plan into a clean, structured editable Calotrix plan (${planType === 'workout' ? 'workout plan' : planType === 'diet' ? 'diet plan' : 'auto-detect diet or workout'}).
If quantities are vague (like "1 bowl", "some paneer", "a handful", "less oil"), set isUncertain: true and explain briefly in uncertainReason (e.g. "Check bowl size", "Check paneer weight").
${rawText ? `\nPlan text:\n${rawText.slice(0, 12000)}` : ''}`,
    });

    const limits = await readAppLimitsWithCallerToken(req.headers.authorization);
    const model = 'gemini-4-hydrogen';
    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedType: { type: Type.STRING },
            title: { type: Type.STRING },
            targetKcal: { type: Type.NUMBER },
            meals: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slot: { type: Type.STRING },
                  timeLabel: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  calories: { type: Type.NUMBER },
                  protein: { type: Type.NUMBER },
                  carbs: { type: Type.NUMBER },
                  fat: { type: Type.NUMBER },
                  isUncertain: { type: Type.BOOLEAN },
                  uncertainReason: { type: Type.STRING },
                },
                required: ['slot', 'timeLabel', 'summary', 'calories', 'protein', 'carbs', 'fat', 'isUncertain'],
              },
            },
            workoutDays: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dayLabel: { type: Type.STRING },
                  focus: { type: Type.STRING },
                  durationMin: { type: Type.NUMBER },
                  exercises: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        sets: { type: Type.NUMBER },
                        reps: { type: Type.STRING },
                        restSec: { type: Type.NUMBER },
                        isUncertain: { type: Type.BOOLEAN },
                        uncertainReason: { type: Type.STRING },
                      },
                      required: ['name', 'sets', 'reps', 'restSec', 'isUncertain'],
                    },
                  },
                },
                required: ['dayLabel', 'focus', 'durationMin', 'exercises'],
              },
            },
          },
          required: ['detectedType', 'title', 'meals', 'workoutDays'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    const usage = { model, ...estimateGeminiCost(response.usageMetadata) };
    res.json({
      detectedType: parsed.detectedType === 'workout' ? 'workout' : 'diet',
      title: String(parsed.title || 'Imported Coach Plan').slice(0, 140),
      targetKcal: Math.max(1200, Math.round(Number(parsed.targetKcal) || 2000)),
      meals: Array.isArray(parsed.meals) ? parsed.meals : [],
      workoutDays: Array.isArray(parsed.workoutDays) ? parsed.workoutDays : [],
      usage,
      limits,
    });
  } catch (error) {
    console.error('AI import plan error:', error);
    const message = error instanceof Error ? error.message : 'Failed to parse plan.';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Calotrix server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
