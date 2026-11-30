import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aps-db-cache-'));
process.env.APS_DB_PATH = path.join(dir, 'db.json');

const base = () => ({ projects: [{ id: 'p1', name: 'Dự án 1' }], employees: [], tasks: [], overtimes: [], ganttItems: [] });
const day = (date, hour) => new Date(Date.UTC(...date, hour)).toISOString();
fs.writeFileSync(process.env.APS_DB_PATH, JSON.stringify({
  ...base(),
  delivery: { users: [], sessions: [], templates: [], projects: { p1: {
    records: { a: { level: 50 }, b: { level: 0 } },
    audit: [{ id: 'x', before: { a: { level: 0 }, b: { level: 0 } }, after: { a: { level: 50 }, b: { level: 0 } } }],
    // Cùng một ngày (giờ VN) có 3 bản chụp → chỉ giữ bản cuối.
    history: [{ at: day([2026, 10, 1], 1), output: 1 }, { at: day([2026, 10, 1], 5), output: 2 }, { at: day([2026, 10, 1], 9), output: 3 }],
  } } },
}));

const { readDb, readDbView, readDbWithoutDelivery, writeDb } = await import('../src/models/db.js');

test('nạp dữ liệu: nhật ký / lịch sử Tiến độ cũ được thu gọn và ghi lại', () => {
  const data = readDbView().delivery.projects.p1;
  assert.deepEqual(data.audit[0].before, { a: { level: 0 } });
  assert.deepEqual(data.audit[0].after, { a: { level: 50 } });
  assert.deepEqual(data.history.map(row => row.output), [3]);
  const onDisk = JSON.parse(fs.readFileSync(process.env.APS_DB_PATH, 'utf-8'));
  assert.equal(onDisk.delivery.projects.p1.history.length, 1);
});

test('readDb trả bản riêng: sửa mà không lưu thì dữ liệu dùng chung không đổi', () => {
  const copy = readDb();
  copy.projects[0].name = 'Đã sửa nhưng chưa lưu';
  assert.equal(readDbView().projects[0].name, 'Dự án 1');
  assert.equal(readDb().projects[0].name, 'Dự án 1');
});

test('writeDb cập nhật bộ nhớ; người gọi sửa tiếp đối tượng của mình sau khi lưu cũng không lệch', () => {
  const db = readDb();
  db.projects[0].name = 'Tên mới';
  assert.equal(writeDb(db), true);
  db.projects[0].name = 'Sửa sau khi lưu';
  assert.equal(readDbView().projects[0].name, 'Tên mới');
});

test('readDbWithoutDelivery: sửa nhân sự / task là bản riêng; phần Tiến độ dùng chung nhưng xóa dự án không ảnh hưởng', () => {
  const copy = readDbWithoutDelivery();
  copy.projects[0].name = 'Chưa lưu';
  delete copy.delivery.projects.p1;
  assert.equal(readDbView().projects[0].name, 'Tên mới');
  assert.ok(readDbView().delivery.projects.p1);
});

test('file bị thay từ bên ngoài (đồng bộ / khôi phục) thì đọc lại', () => {
  readDbView();
  fs.writeFileSync(process.env.APS_DB_PATH, JSON.stringify({ ...base(), projects: [{ id: 'p1', name: 'Từ máy chủ khác, tên dài hơn' }] }));
  assert.equal(readDbView().projects[0].name, 'Từ máy chủ khác, tên dài hơn');
});
