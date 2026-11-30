/**
 * Giữ nhật ký / lịch sử dự án gọn (người dùng chốt 30/11/2026) — trước đây mỗi lần cập nhật chép toàn bộ:
 * - Nhật ký (audit): chỉ lưu bản ghi của task bị đổi (trước / sau), không chép cả dự án.
 *   Báo cáo chất lượng (companyQualityReport) chỉ cần các task có đổi mức nên vẫn đúng.
 * - Lịch sử (history): mỗi ngày (giờ Việt Nam) giữ 1 bản — bản mới nhất trong ngày thay bản cũ.
 *   Chốt tháng lấy bản cuối tháng nên vẫn đúng.
 * Dữ liệu cũ được thu gọn theo cùng quy tắc ở lần ghi kế tiếp (nhật ký không mất thông tin thay đổi).
 */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Phần khác nhau giữa hai bộ bản ghi theo task: { before, after } chỉ gồm task có đổi. */
export function recordsDiff(before = {}, after = {}) {
  const changedBefore = {}, changedAfter = {};
  for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (same(before?.[key], after?.[key])) continue;
    if (before?.[key] !== undefined) changedBefore[key] = before[key];
    if (after?.[key] !== undefined) changedAfter[key] = after[key];
  }
  return { before: changedBefore, after: changedAfter };
}

/** Thu gọn các dòng nhật ký cũ còn chép toàn bộ; trả true nếu có dòng được thu gọn. */
function compactAudit(audit) {
  let changed = false;
  for (const row of audit) {
    if (row.compact || !row.before || !row.after) continue;
    Object.assign(row, recordsDiff(row.before, row.after), { compact: true });
    changed = true;
  }
  return changed;
}

/** Ghi một dòng nhật ký chỉ với task bị đổi; thu gọn các dòng cũ còn chép toàn bộ. */
export function pushAudit(audit, entry) {
  compactAudit(audit);
  const hasRecords = entry.before !== undefined || entry.after !== undefined;
  audit.push(hasRecords ? { ...entry, ...recordsDiff(entry.before, entry.after), compact: true } : entry);
}

const vnDay = at => { const time = Date.parse(at); return Number.isFinite(time) ? new Date(time + 7 * 3600000).toISOString().slice(0, 10) : ''; };

/** Thêm bản chụp lịch sử: cùng ngày thì thay bản cuối của ngày đó; thu gọn lịch sử cũ còn nhiều bản / ngày. */
function compactHistory(history) {
  const lastPerDay = new Map();
  history.forEach((row, index) => lastPerDay.set(vnDay(row.at) || `#${index}`, index));
  if (lastPerDay.size === history.length) return false;
  const keep = new Set(lastPerDay.values());
  const kept = history.filter((_, index) => keep.has(index));
  history.splice(0, history.length, ...kept);
  return true;
}

/** Thu gọn nhật ký / lịch sử của mọi dự án (chạy khi nạp dữ liệu); trả true nếu có thay đổi cần ghi. */
export function compactDeliveryLogs(db) {
  let changed = false;
  for (const data of Object.values(db?.delivery?.projects || {})) {
    if (Array.isArray(data?.audit) && compactAudit(data.audit)) changed = true;
    if (Array.isArray(data?.history) && compactHistory(data.history)) changed = true;
  }
  return changed;
}

export function pushDailySnapshot(history, entry) {
  compactHistory(history);
  if (history.length && vnDay(history.at(-1).at) && vnDay(history.at(-1).at) === vnDay(entry.at)) history[history.length - 1] = entry;
  else history.push(entry);
}
