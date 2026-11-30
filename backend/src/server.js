import { readDb,writeDb } from './models/db.js';
import { updateOperationsJobs } from './utils/operationsJobs.js';
import express from 'express';
import cors from 'cors';
import zlib from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';
import apiRoutes from './routes/api.js';

const app = express();
const PORT = process.env.PORT || 5000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(__dirname, '../../frontend/dist');

// CORS: web chạy cùng tên miền với API (backend phục vụ luôn frontend, Vite dev dùng proxy) nên mặc định
// không cho trang web khác gọi API. Cần mở cho tên miền khác thì đặt APS_CORS_ORIGINS="https://a.vn,https://b.vn".
const corsOrigins = String(process.env.APS_CORS_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean);
app.use(cors({ origin: corsOrigins.length ? corsOrigins : false }));
app.use(express.json({ limit: '15mb' }));
// Nén gzip các phản hồi JSON lớn (dữ liệu dự án vài trăm KB – vài MB → nhỏ hơn 5–10 lần khi truyền qua mạng).
app.use((req, res, next) => {
  const sendJson = res.json.bind(res);
  res.json = body => {
    const text = JSON.stringify(body);
    if (text === undefined || text.length < 4096 || !/gzip/.test(String(req.headers['accept-encoding'] || ''))) return sendJson(body);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    return res.send(zlib.gzipSync(text, { level: 6 }));
  };
  next();
});

// Gắn các đường dẫn API của hệ thống
app.use('/api', apiRoutes);

// Phục vụ giao diện web (bản build của frontend)
app.use(express.static(dist));

// Mọi đường dẫn còn lại trả về index.html (để /hr, /tasks... không bị 404)
app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(`🚀 APS Vietnam Backend Server đang chạy tại:`);
  console.log(`👉 http://localhost:${PORT}`);
  console.log(`👉 API Endpoint: http://localhost:${PORT}/api`);
  console.log(`=======================================================`);
});

const runJobs=()=>{try{const db=readDb();if(updateOperationsJobs(db))writeDb(db);}catch(error){console.error('Tác vụ nhắc hạn:',error.message);}};
setInterval(runJobs,60000).unref();
runJobs();
