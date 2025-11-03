// server.js （ESM）
import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import { Client } from '@line/bot-sdk';
import OpenAI from 'openai';
import axios from 'axios';

const app = express();
app.use(express.json({ verify: rawBodySaver }));
function rawBodySaver(req, res, buf) { req.rawBody = buf; }

// --- LINE SDK 設定 ---
const lineClient = new Client({
  channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN,
  channelSecret: process.env.LINE_CHANNEL_SECRET,
});

// --- OpenAI SDK 設定 ---
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// 署名検証（LINE Webhook）
function validateLineSignature(req) {
  const signature = req.get('X-Line-Signature');
  const hmac = crypto
    .createHmac('sha256', process.env.LINE_CHANNEL_SECRET)
    .update(req.rawBody)
    .digest('base64');
  return hmac === signature;
}

// 動画生成ジョブ起動（Sora 2）
async function startVideoJob(prompt) {
  // 例：Videos API のジョブ作成
  // 実際のパラメータ名・パスは最新ドキュメントを確認してください。:contentReference[oaicite:8]{index=8}
  const resp = await openai.videos.generate({
    model: process.env.SORA_MODEL || 'sora-2',
    prompt,
    duration: Number(process.env.SORA_DURATION || 10), // 秒
    size: process.env.SORA_SIZE || 'portrait-720p',
    audio: 'on',
  });
  // 例：resp.id がジョブID、resp.status が 'queued' / 'processing' 等
  return resp.id;
}

// ジョブ完了までポーリング（単純化）
async function waitForVideo(jobId, { timeoutMs = 180000, intervalMs = 5000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // 例：GET /v1/videos/{id}
    const status = await openai.videos.retrieve(jobId);
    if (status.status === 'completed') {
      // 例：完成アセットURL
      // status.assets.video_url / status.assets.thumbnail_url などを想定
      return {
        videoUrl: status.assets?.video_url,
        thumbnailUrl: status.assets?.thumbnail_url,
      };
    }
    if (status.status === 'failed' || Date.now() > deadline) {
      throw new Error(`Video generation failed or timed out: ${status.status}`);
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
}

// LINEの video message を送る
async function pushVideo(userId, { videoUrl, thumbnailUrl }) {
  // LINEのvideoメッセージは HTTPS の動画URLとプレビュー画像URLが必須。:contentReference[oaicite:9]{index=9}
  await lineClient.pushMessage(userId, {
    type: 'video',
    originalContentUrl: videoUrl,
    previewImageUrl: thumbnailUrl,
  });
}

// Webhook
app.post('/webhook', async (req, res) => {
  if (!validateLineSignature(req)) return res.sendStatus(403);

  const events = req.body.events || [];
  // LINEが再送する場合あり。events配列を順に処理。:contentReference[oaicite:10]{index=10}
  await Promise.all(events.map(async (ev) => {
    if (ev.type !== 'message' || ev.message.type !== 'text') return;

    const userId = ev.source?.userId;
    const prompt = (ev.message.text || '').trim();
    if (!prompt) {
      return lineClient.replyMessage(ev.replyToken, { type: 'text', text: 'プロンプトが空です。' });
    }

    // 1) すぐreply（トークン有効時間内）
    await lineClient.replyMessage(ev.replyToken, {
      type: 'text',
      text: `生成を開始しました（~${process.env.SORA_DURATION || 10}秒）。完了次第お送りします。`,
    });

    // 2) 非同期で生成→完了後にpush
    (async () => {
      try {
        const jobId = await startVideoJob(prompt);
        const assets = await waitForVideo(jobId, { timeoutMs: 180000 });

        // サムネが無い場合は代替画像（自前CDNや固定画像）にフォールバックでもOK
        const thumb = assets.thumbnailUrl || 'https://cdn.ngrok.com/static/img/placeholder.jpg';
        await pushVideo(userId, { videoUrl: assets.videoUrl, thumbnailUrl: thumb });
      } catch (err) {
        await lineClient.pushMessage(userId, { type: 'text', text: `生成失敗：${err.message}` });
      }
    })();
  }));

  // LINEへ200を即返し
  res.sendStatus(200);
});

// 健康診断（あなたの既存 /health でOK）
app.get('/health', (_, res) => res.status(200).send('ok'));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Listening on :${port}`));
