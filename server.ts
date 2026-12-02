import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { RefrigeratorV1Server, deriveEsp32SecretKey } from './server/v1ProtocolServer';
import { VirtualEsp32Plant } from './server/esp32PlantSim';

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);

  // Initialize Refrigerator Server v1 WebSocket endpoint at /v1
  const v1Server = new RefrigeratorV1Server(server, process.env.MASTER_KEY);
  const masterKey = v1Server.getMasterKey();

  // Initialize Gemini AI client on server-side only
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // Server-side AI PID & Thermal Tuning Agent endpoint
  app.post('/api/ai/tune', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Add your key in Settings > Secrets.',
        });
      }

      const { prompt, deviceName, currentTelemetry, metrics, recentSamples } = req.body ?? {};
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Missing tuning prompt.' });
      }

      const systemInstruction = `You are an expert industrial refrigeration & process control engineer assisting a factory engineering team with CryoLoop Studio (Refrigerator Server v1).
Analyze the live thermal telemetry, PID term decomposition (P, I, D %), valve opening (%), step-response performance metrics (overshoot, settling time, steady-state error, oscillation), and register state.
Provide precise, practical engineering guidance and concrete register updates when appropriate.

Register scaling & valid operating ranges:
- mode: 0 = Manual Valve, 1 = Auto PID Standard, 2 = Auto PID Cascade Pull-Down, 3 = Auto PID Eco Trim Hold
- kp: 0.00 to 100.00 (%/°C)
- ki: 0.000 to 5.000 (1/s)
- kd: 0.00 to 200.00 (s)
- setpointTemp: -45.00 to 30.00 (°C)
- manualValveCmd: 0.0 to 100.0 (%) [used when mode=0]
- deadband: 0.00 to 5.00 (°C)
- derivativeTau: 0.2 to 30.0 (s)
- antiWindup: boolean

Rules:
- Only include parameters in recommendedChanges that actually need adjustment to address the engineer's goal or observed loop instability.
- If the system is oscillating, reduce Kp or Ki, or increase Kd / derivativeTau.
- If there is steady-state offset (droop), increase Ki slightly and verify antiWindup is true.
- For rapid pull-down to a much colder setpoint, recommend mode=2 (Cascade Pull-Down) with appropriate gains.
- For manual valve testing or open-loop step tests, recommend mode=0 with explicit manualValveCmd.`;

      const contextPayload = {
        deviceName: deviceName ?? 'Unknown Unit',
        currentTelemetry,
        performanceMetrics: metrics,
        recentSamplesCount: Array.isArray(recentSamples) ? recentSamples.length : 0,
        recentSamples: Array.isArray(recentSamples) ? recentSamples.slice(-40) : [],
      };

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Engineer Request: ${prompt}\n\nLive Loop Context:\n${JSON.stringify(contextPayload, null, 2)}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              diagnosis: {
                type: Type.STRING,
                description: 'Detailed engineering analysis of loop behavior, PID terms, and thermal dynamics.',
              },
              summary: {
                type: Type.STRING,
                description: 'Concise 1-2 sentence action summary for the factory team.',
              },
              confidence: {
                type: Type.STRING,
                description: 'high, medium, or low',
              },
              recommendedChanges: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    parameter: {
                      type: Type.STRING,
                      description:
                        'One of: mode, kp, ki, kd, setpointTemp, manualValveCmd, deadband, derivativeTau, antiWindup',
                    },
                    value: {
                      type: Type.NUMBER,
                      description: 'Numeric value (use 1 or 0 for boolean antiWindup)',
                    },
                    reason: {
                      type: Type.STRING,
                      description: 'Short technical rationale for this parameter change.',
                    },
                  },
                  required: ['parameter', 'value', 'reason'],
                },
              },
            },
            required: ['diagnosis', 'summary', 'confidence', 'recommendedChanges'],
          },
        },
      });

      const text = (response.text ?? '{}').trim();
      const parsed = JSON.parse(text);
      return res.json(parsed);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI tuning recommendation.';
      console.error('[AI Tune Error]:', err);
      return res.status(500).json({ error: message });
    }
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', protocol: 'refrigerator-v1', endpoint: '/v1' });
  });

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CryoLoop Studio listening on http://localhost:${PORT} (WebSocket /v1 active)`);

    // Launch two virtual ESP32 refrigeration plants connecting over real /v1 WebSocket
    const localWsUrl = `ws://127.0.0.1:${PORT}/v1`;
    const unitA = new VirtualEsp32Plant(
      localWsUrl,
      {
        mac: 'A4CF12984B010001',
        name: 'Blast Chiller Unit A',
        firmwareVersion: '1.4.2',
        initialTemp: -10.5,
        setpointTemp: -18.0,
        ambientTemp: 26.5,
        thermalMass: 1850,
        coolingCapacityWatts: 2800,
        heatLeakCoeff: 18,
        initialHeatLoadWatts: 420,
        kp: 6.5,
        ki: 0.14,
        kd: 14.0,
        mode: 1,
      },
      deriveEsp32SecretKey(masterKey, 'A4CF12984B010001')
    );

    const unitB = new VirtualEsp32Plant(
      localWsUrl,
      {
        mac: 'A4CF12984B020002',
        name: 'Cold Storage Line B',
        firmwareVersion: '1.5.0',
        initialTemp: 5.2,
        setpointTemp: 2.0,
        ambientTemp: 24.0,
        thermalMass: 3200,
        coolingCapacityWatts: 2200,
        heatLeakCoeff: 22,
        initialHeatLoadWatts: 310,
        kp: 8.2,
        ki: 0.09,
        kd: 18.5,
        mode: 1,
      },
      deriveEsp32SecretKey(masterKey, 'A4CF12984B020002')
    );

    unitA.start();
    unitB.start();
  });
}

startServer();
