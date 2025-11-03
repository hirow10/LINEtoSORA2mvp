// server.js
import express from 'express';
const app = express();

app.use(express.json());

// ✅ ヘルスチェック
app.get('/health', (req, res) => {
  res.status(200).send('ok');  // 文字列でも JSON でも可
});

// 参考: LINEのWebhook（すでにあればそのままでOK）
app.post('/webhook', (req, res) => {
  // まず即200を返す（Verifyやタイムアウト回避）
  res.sendStatus(200);

  // ここに events の処理などを書く
  // console.log(JSON.stringify(req.body, null, 2));
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
