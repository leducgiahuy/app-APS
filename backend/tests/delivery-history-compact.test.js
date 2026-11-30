import test from 'node:test';
import assert from 'node:assert/strict';
import { pushAudit, pushDailySnapshot, recordsDiff } from '../src/utils/deliveryHistory.js';

test('nhật ký chỉ lưu task bị đổi; dòng cũ chép toàn bộ được thu gọn', () => {
  const a = { level: 0 }, b = { level: 20 };
  assert.deepEqual(recordsDiff({ t1: a, t2: a }, { t1: a, t2: b, t3: a }), { before: { t2: a }, after: { t2: b, t3: a } });
  const audit = [{ id: 'old', before: { t1: a, t2: a }, after: { t1: a, t2: b } }, { id: 'month', action: 'closeMonth' }];
  pushAudit(audit, { id: 'new', before: { t1: a, t2: b }, after: { t1: b, t2: b } });
  assert.deepEqual(audit[0].after, { t2: b }, 'dòng cũ còn task có đổi');
  assert.deepEqual(audit[1], { id: 'month', action: 'closeMonth' }, 'dòng không có bản ghi giữ nguyên');
  assert.deepEqual([audit[2].before, audit[2].after], [{ t1: a }, { t1: b }]);
});

test('lịch sử giữ 1 bản mỗi ngày (giờ Việt Nam), bản mới nhất trong ngày', () => {
  const history = [
    { at: '2026-11-25T02:00:00Z', output: 1 }, { at: '2026-11-25T09:00:00Z', output: 2 },
    { at: '2026-11-25T18:00:00Z', output: 3 }, // 01:00 ngày 26/11 giờ VN
  ];
  pushDailySnapshot(history, { at: '2026-11-26T03:00:00Z', output: 4 });
  assert.deepEqual(history.map(row => row.output), [2, 4], 'ngày 25 giữ bản cuối; ngày 26 bản mới thay bản cũ');
  pushDailySnapshot(history, { at: '2026-11-27T03:00:00Z', output: 5 });
  assert.deepEqual(history.map(row => row.output), [2, 4, 5]);
});
