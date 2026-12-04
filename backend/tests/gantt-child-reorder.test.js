import test from 'node:test';
import assert from 'node:assert/strict';
import { relocateGanttTask } from '../src/utils/ganttRelocate.js';

// Như ảnh: A3.1 có task con A3.1.1, A3.1.5 (tạo sau, nằm thứ 2), A3.1.2, A3.1.3, A3.1.4.
const seed = () => {
  const t = (id, code, extra = {}) => ({ id, code, title: id, projectId: 'p', parentGroupId: 'A3', parentTaskId: 'a31', startDate: '2026-12-12', endDate: '2026-12-14', ...extra });
  const ganttItems = [
    { id: 'A3', isGroup: true, code: 'A3', title: 'A3. Lập hồ sơ', projectId: 'p', parentGroupId: 'A', startDate: '2026-12-12', endDate: '2026-12-22' },
    t('a31', 'A3.1', { parentTaskId: '' }),
    t('x1', 'A3.1.1'),
    t('x5', 'A3.1.5', { dependencies: ['x1'] }),
    t('x2', 'A3.1.2', { dependencies: ['x5'] }),
    t('x21', 'A3.1.2.1', { parentTaskId: 'x2' }),
    t('x3', 'A3.1.3', { dependencies: ['x2'] }),
    t('x4', 'A3.1.4', { dependencies: ['x3'] }),
  ];
  return { ganttItems, tasks: ganttItems.filter(item => !item.isGroup).map(item => ({ id: `task-${item.id}`, ganttId: item.id, projectId: 'p', code: item.code })) };
};
const code = (db, id) => db.ganttItems.find(item => item.id === id).code;
const children = db => db.ganttItems.filter(item => item.parentTaskId === 'a31').map(item => item.id);

test('kéo task con xuống cuối: đổi thứ tự trong task cha và đánh số lại liền', () => {
  const db = seed();
  assert.equal(relocateGanttTask(db, 'x5', { groupId: 'A3', beforeId: '' }), '');
  assert.deepEqual(children(db), ['x1', 'x2', 'x3', 'x4', 'x5']);
  assert.deepEqual(['x1', 'x2', 'x3', 'x4', 'x5'].map(id => code(db, id)), ['A3.1.1', 'A3.1.2', 'A3.1.3', 'A3.1.4', 'A3.1.5']);
  assert.equal(code(db, 'x21'), 'A3.1.2.1', 'cháu đổi theo');
  assert.deepEqual(db.ganttItems.find(item => item.id === 'x2').dependencies, ['x1'], 'chỗ cũ nối thẳng qua');
});

test('kéo task con lên giữa: nhận số theo chỗ thả, các task sau lùi số; Công việc cùng STT', () => {
  const db = seed();
  assert.equal(relocateGanttTask(db, 'x4', { groupId: 'A3', beforeId: 'x5' }), '');
  assert.deepEqual(children(db), ['x1', 'x4', 'x5', 'x2', 'x3']);
  assert.deepEqual(['x1', 'x4', 'x5', 'x2', 'x3'].map(id => code(db, id)), ['A3.1.1', 'A3.1.2', 'A3.1.3', 'A3.1.4', 'A3.1.5']);
  assert.equal(code(db, 'x21'), 'A3.1.4.1');
  assert.equal(db.tasks.find(task => task.ganttId === 'x2').code, 'A3.1.4');
});

test('task con không được thả sang task cha khác', () => {
  const db = seed();
  assert.match(relocateGanttTask(db, 'x5', { groupId: 'A3', beforeId: 'x21' }), /cùng task cha/);
});

test('đổi STT task con trùng số task con khác = chèn vào chỗ đó, cả nhóm đánh số lại liền', async () => {
  const { applyWbsCodeChange } = await import('../src/utils/ganttCode.js');
  const db = seed();
  const item = db.ganttItems.find(row => row.id === 'x4');
  assert.equal(applyWbsCodeChange(db, item, 'A3.1.2'), '');
  // Task đổi thành A3.1.2 đứng ngay sau A3.1.1, mang đúng số đã nhập; các task sau lùi số.
  assert.deepEqual(children(db), ['x1', 'x4', 'x5', 'x2', 'x3']);
  assert.deepEqual(['x1', 'x4', 'x5', 'x2', 'x3'].map(id => code(db, id)), ['A3.1.1', 'A3.1.2', 'A3.1.3', 'A3.1.4', 'A3.1.5']);
});
