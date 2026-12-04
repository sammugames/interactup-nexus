require('dotenv').config();
const express = require('express');
const https = require('https');
const path = require('path');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/evaluate-speech', (req, res) => {
  const { topic, speechText } = req.body || {};
  if (!speechText || String(speechText).trim().length < 15) {
    return res.status(400).json({ ok: false, error: 'Write or speak at least 2 sentences on the topic!' });
  }

  const key = (process.env.HACKCLUB_AI_KEY || '').trim();
  const payload = JSON.stringify({
    model: 'particle-ai/particle-1:free',
    messages: [
      {
        role: 'system',
        content: 'You are an encouraging InteractUp public speaking mentor. Evaluate a student\'s 2-minute impromptu debate response in 3 crisp bullet points: 1) Clarity & Hook Score (/10), 2) What they did great, 3) One quick tip to command the stage.'
      },
      {
        role: 'user',
        content: `Topic: ${topic}\nStudent Speech: ${String(speechText).slice(0, 2000)}`
      }
    ],
    max_tokens: 260,
    temperature: 0.6
  });

  const apiReq = https.request({
    hostname: '://hackclub.com',
    path: '/proxy/v1/chat/completions',
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload)
    }
  }, (apiRes) => {
    let raw = '';
    apiRes.on('data', c => raw += c);
    apiRes.on('end', () => {
      try {
        const parsed = JSON.parse(raw);
        const text = (parsed?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        res.json({ ok: true, feedback: text || 'Great confidence! Keep structuring your opening hook clearly.' });
      } catch (e) {
        res.json({ ok: true, feedback: 'Strong effort! Start with a bold opening statement and end with a clear takeaway.' });
      }
    });
  });

  apiReq.on('error', () => res.json({ ok: true, feedback: 'Great structure! Focus on pacing and a strong closing line.' }));
  apiReq.write(payload);
  apiReq.end();
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`InteractUp Nexus running on http://localhost:${PORT}`));
