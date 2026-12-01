import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDelivery } from '../../frontend/src/utils/deliveryMetrics.js';

const db = {
  projects: [{ id: 'p', name: 'Dự án', startDate: '2026-11-26', endDate: '2026-12-31' }],
  employees: [{ id: 'e', name: 'Thịnh' }],
  tasks: [],
  ganttItems: [
    { id: 'done', projectId: 'p', title: 'Đã xong', status: 'completed', startDate: '2026-11-26', endDate: '2026-11-26', contractWork: 2 },
    { id: 'run', projectId: 'p', title: 'Đang làm', status: 'in_progress', startDate: '2026-11-27', endDate: '2026-11-30', contractWork: 1 },
  ],
};
const sheet = (id, taskId, hours, status) => ({ id, taskId, employeeId: 'e', date: '2026-11-27', hours, status, source: 'manual' });

test('giờ chờ duyệt: hiện ở số tạm tính, số chính thức vẫn chỉ tính giờ đã duyệt', () => {
  const data = { settings: {}, records: { done: { level: 100 } }, timesheets: [sheet('a', 'done', 8, 'approved'), sheet('b', 'done', 4, 'pending'), sheet('c', 'run', 8, 'submitted'), sheet('d', 'run', 8, 'rejected')] };
  const { taskMetrics } = computeDelivery(db, 'p', data, new Date('2026-11-28T03:00:00Z'));

  // Task đã xong: chính thức 1 công (8h đã duyệt); tạm tính 1,5 công (thêm 4h chờ duyệt); Dự báo = Thực tế.
  assert.equal(taskMetrics.done.actualWork, 1);
  assert.equal(taskMetrics.done.forecastWork, 1);
  assert.equal(taskMetrics.done.pendingWork, 0.5);
  assert.equal(taskMetrics.done.tentative.actualWork, 1.5);
  assert.equal(taskMetrics.done.tentative.forecastWork, 1.5);
  assert.equal(taskMetrics.done.tentative.varianceWork, -0.5);

  // Task đang làm: chưa có giờ duyệt → chính thức 0; giờ đã gửi (submitted) tính tạm, giờ bị từ chối không tính.
  assert.equal(taskMetrics.run.actualWork, 0);
  assert.equal(taskMetrics.run.pendingWork, 1);
  assert.equal(taskMetrics.run.tentative.actualWork, 1);
  assert.ok(taskMetrics.run.tentative.forecastWork >= 1);
});

test('không có giờ chờ duyệt: số tạm tính trùng số chính thức', () => {
  const { taskMetrics } = computeDelivery(db, 'p', { settings: {}, timesheets: [sheet('a', 'done', 8, 'approved')] }, new Date('2026-11-28T03:00:00Z'));
  assert.equal(taskMetrics.done.pendingWork, 0);
  assert.equal(taskMetrics.done.tentative.actualWork, taskMetrics.done.actualWork);
  assert.equal(taskMetrics.done.tentative.forecastWork, taskMetrics.done.forecastWork);
});
