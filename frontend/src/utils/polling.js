/**
 * Tự hỏi máy chủ định kỳ — mặc định 60 giây, chỉ khi tab đang được xem.
 * Trước đây mỗi tab mở hỏi 10–30 giây / lần kể cả khi ẩn, nhiều người mở web cùng lúc làm máy chủ quá tải.
 * Quay lại tab thì hỏi ngay để dữ liệu mới. Trả về hàm hủy (gọi trong cleanup của useEffect).
 */
export const POLL_MS = 60000;

export function pollWhileVisible(fn, ms = POLL_MS) {
  const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  const timer = window.setInterval(() => { if (visible()) fn(); }, ms);
  const onVisibility = () => { if (visible()) fn(); };
  document.addEventListener('visibilitychange', onVisibility);
  return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
}
