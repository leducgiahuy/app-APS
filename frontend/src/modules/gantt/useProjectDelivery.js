import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { deliveryApi } from './deliveryApi';
import { pollWhileVisible } from '../../utils/polling.js';

export function useProjectDelivery(projectId, onSharedDataChange) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const currentProject = useRef(projectId);
  useLayoutEffect(() => { currentProject.current = projectId; }, [projectId]);
  const onSharedDataChangeRef = useRef(onSharedDataChange);
  useLayoutEffect(() => { onSharedDataChangeRef.current = onSharedDataChange; }, [onSharedDataChange]);
  const dataRef = useRef(null);
  const sequence = useRef(0);
  const busy = useRef(false);
  // Lần tải lại định kỳ (30 giây, khi quay lại cửa sổ) thường không có gì mới: dữ liệu y hệt thì giữ nguyên,
  // không vẽ lại cả bảng + Gantt (trước đây gây khựng mỗi 30 giây và mỗi lần bấm lại vào cửa sổ trình duyệt).
  const accept = useCallback((id, value) => {
    if (id !== currentProject.current) return;
    const text = JSON.stringify(value);
    setError('');
    if (dataRef.current?.projectId === id && dataRef.current.text === text) return;
    dataRef.current = { projectId: id, value, text };
    setSnapshot({ projectId: id, value });
  }, []);
  const refresh = useCallback(async () => {
    if (!projectId || projectId === 'ALL' || busy.current) return;
    const request = ++sequence.current;
    try { const response = await deliveryApi.get(projectId); if (request === sequence.current) accept(projectId, response.data); }
    catch (error) { if (projectId === currentProject.current && request === sequence.current) setError(error.message); }
  }, [projectId, accept]);
  useEffect(() => {
    const activeSequence = sequence;
    refresh();
    const stopPolling = pollWhileVisible(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      stopPolling();
      window.removeEventListener('focus', refresh);
      activeSequence.current += 1;
    };
  }, [refresh]);
  const mutate = async (action, value = {}, taskId, id) => {
    if (busy.current) throw new Error('Đang lưu thao tác trước.');
    if (dataRef.current?.projectId !== projectId) throw new Error('Dữ liệu dự án chưa tải xong.');
    busy.current = true; setSaving(true); sequence.current++;
    try { const response = await deliveryApi.update(projectId, { action, value, taskId, id, revision: dataRef.current.value.revision }); accept(projectId, response.data); if (['task', 'confirm', 'approveTimesheet', 'applyTemplate', 'customerRequest', 'meetingMinute', 'change', 'changeAppendix', 'revokeEvidence', 'revokeConfirmation'].includes(action)) await onSharedDataChangeRef.current?.(); return response.data; }
    catch (error) { if (error.status === 409) { const latest = await deliveryApi.get(projectId); accept(projectId, latest.data); } throw error; }
    finally { busy.current = false; setSaving(false); }
  };
  const upload = async (taskId, file, kind) => {
    if (busy.current) throw new Error('Đang lưu thao tác trước.');
    busy.current = true; setSaving(true); sequence.current++;
    try { const result = await deliveryApi.upload(projectId, taskId, file, kind); accept(projectId, result.data); return result.evidenceId; }
    finally { busy.current = false; setSaving(false); }
  };
  return { data: snapshot && snapshot.projectId === projectId ? snapshot.value : null, error, saving, refresh, mutate, upload };
}
