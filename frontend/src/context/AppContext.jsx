import React, { createContext, useCallback, useContext, useMemo, useState, useEffect } from 'react';
import { api } from '../api';
import { getCurrentUser, recordActivity } from '../modules/auth/authSession';
import { deliveryViewer } from '../modules/gantt/deliveryApi';
import { permissionsFor } from '../utils/rolePermissions';
import { accountForEmployee } from '../modules/auth/accountEmployeeSync';
import { PageAccessProvider, usePageAccess } from './PageAccessContext';
import { isLunchTime, vnDateKey } from '../utils/workSchedule';
import { isOvertimeShift } from '../utils/shift';
import { pollWhileVisible } from '../utils/polling.js';

const AppContext = createContext();
// Tách khỏi AppContext để mỗi tích tắc đồng hồ hay mỗi lần thu/mở menu không bắt mọi trang vẽ lại
// (trang Dự án mất ~60ms mỗi lần vẽ lại nên bị giật). Chỉ phần nào cần mới đăng ký các context này.
const ClockContext = createContext(new Date());
const MinuteContext = createContext(new Date());
const LayoutContext = createContext(null);

const sameMinute = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate() && a.getHours() === b.getHours() && a.getMinutes() === b.getMinutes();

function ClockProvider({ children }) {
  const [now, setNow] = useState(() => new Date());
  const [minute, setMinute] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      const next = new Date();
      setNow(next);
      setMinute(previous => sameMinute(previous, next) ? previous : next);
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return <MinuteContext.Provider value={minute}><ClockContext.Provider value={now}>{children}</ClockContext.Provider></MinuteContext.Provider>;
}

function LayoutProvider({ children }) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const value = useMemo(() => ({ sidebarCollapsed, setSidebarCollapsed, mobileMenuOpen, setMobileMenuOpen }), [sidebarCollapsed, mobileMenuOpen]);
  return <LayoutContext.Provider value={value}>{children}</LayoutContext.Provider>;
}

export function AppProvider({ children }) {
  return <ClockProvider><LayoutProvider><PageAccessProvider><AppStateProvider>{children}</AppStateProvider></PageAccessProvider></LayoutProvider></ClockProvider>;
}

/** Giờ hiện tại cập nhật từng giây — chỉ dùng cho đồng hồ hiển thị. */
export function useClock() {
  return useContext(ClockContext);
}

/** Trạng thái thu gọn menu trái (desktop) và menu trượt (mobile). */
export function useLayout() {
  return useContext(LayoutContext);
}

function AppStateProvider({ children }) {
  // Theme Light/Dark Mode
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('aps_theme') || 'light';
  });

  // Tab điều hướng chính
  const [activeTab, setActiveTabState] = useState('work-hub');
  const [workHubSection, setWorkHubSection] = useState('my-work');
  // Kỳ xem của Quản Lý Nhân Sự (Ngày / Tháng / Năm…); tháng / năm chọn bằng ô ngày trên thanh tiêu đề.
  const [workloadPeriod, setWorkloadPeriod] = useState('day');
  const [workloadMonth, setWorkloadMonth] = useState(() => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`; });
  const [workloadYear, setWorkloadYear] = useState(() => String(new Date().getFullYear()));
  // Trang Dự án → Chốt sản lượng tháng: 'fiscal-year' khi đang xem Năm tài chính (ô tiêu đề chọn năm TC thay cho tháng).
  const [ganttHeaderMode, setGanttHeaderMode] = useState('month');
  const [fiscalYear, setFiscalYear] = useState(() => { const now = new Date(); return now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1; });
  const setActiveTab = useCallback((nextTab) => {
    if (typeof nextTab === 'function') {
      setActiveTabState(previous => nextTab(previous));
      return;
    }
    if (['my-work', 'hr', 'tasks', 'workload'].includes(nextTab)) {
      setWorkHubSection(nextTab);
      setActiveTabState('work-hub');
      return;
    }
    setActiveTabState(nextTab);
  }, []);
  // Giờ hiện tại theo phút: đủ cho ngày, hạn, quá hạn; đồng hồ từng giây dùng useClock().
  const currentTime = useContext(MinuteContext);

  // Ngày được chọn trên thanh điều hướng ngày
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [dateFollowsToday, setDateFollowsToday] = useState(true);
  const [ganttMonth, setGanttMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Dữ liệu ứng dụng
  const [employees, setEmployees] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [overtimes, setOvertimes] = useState([]);
  const [ganttItems, setGanttItems] = useState([]);
  const [projects, setProjects] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  // Tài khoản phân quyền ở backend (vai trò + nhân sự liên kết). Vai trò lấy theo nguồn quyền tự cập nhật
  // (PageAccessContext) nên đổi vai trò là các nút đổi theo ngay. Chưa tải xong thì coi như quyền thấp nhất;
  // backend vẫn là nơi chặn cuối cùng.
  const [viewer, setViewer] = useState(() => getCurrentUser()?.role === 'admin' ? { role: 'admin' } : null);
  const liveAccess = usePageAccess();
  const viewerRole = (liveAccess.ready && liveAccess.role) || viewer?.role || '';
  // Sửa lịch / phân công / xem mọi task theo ma trận Trang & mục (đổi là áp dụng ngay).
  const permissions = useMemo(() => permissionsFor(viewerRole, liveAccess.access || null), [viewerRole, liveAccess.access]);

  // Thông báo Toast
  const [toast, setToast] = useState(null);

  // Hiển thị thông báo nhanh
  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const announceAutoCheckout = (response) => {
    const endedIds = response?.meta?.autoCheckedOutIds || [];
    if (!endedIds.length) return;
    const endedNames = (response.data || [])
      .filter(employee => endedIds.includes(employee.id))
      .map(employee => employee.name);
    if (endedNames.length) {
      showToast(`Đã đủ giờ ca làm. ${endedNames.join(', ')} đã được tự động kết thúc ca; trạng thái đã chuyển về “Vào văn phòng”.`, 'info');
    }
  };

  // Cập nhật Dark Mode trên HTML root element
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('aps_theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };

  useEffect(() => {
    if (!dateFollowsToday) return;
    // eslint-disable-next-line react/set-state-in-effect
    setSelectedDate(previous => {
      if (previous.getFullYear() === currentTime.getFullYear() &&
          previous.getMonth() === currentTime.getMonth() &&
          previous.getDate() === currentTime.getDate()) return previous;
      return new Date(currentTime.getFullYear(), currentTime.getMonth(), currentTime.getDate());
    });
  }, [currentTime, dateFollowsToday]);

  // Điều hướng ngày: Hôm trước, Hôm nay, Hôm sau
  const goToPrevDay = () => {
    setDateFollowsToday(false);
    setSelectedDate(prev => {
      const d = new Date(prev);
      d.setDate(d.getDate() - 1);
      return d;
    });
  };

  const goToNextDay = () => {
    setDateFollowsToday(false);
    setSelectedDate(prev => {
      const d = new Date(prev);
      d.setDate(d.getDate() + 1);
      return d;
    });
  };

  const goToToday = () => {
    setDateFollowsToday(true);
    setSelectedDate(new Date());
  };

  const selectDate = (date) => {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return;
    setDateFollowsToday(false);
    setSelectedDate(new Date(date.getFullYear(), date.getMonth(), date.getDate()));
  };

  // Tải toàn bộ dữ liệu từ Backend
  const refreshAllData = async () => {
    try {
      setLoading(true);
      let [empRes, taskRes, projRes, ganttRes, statRes] = await Promise.all([
        api.getEmployees(),
        api.getTasks(),
        api.getProjects(),
        api.getGanttItems(),
        api.getStats()
      ]);

      // If getEmployees just initialized sessions for already-open shifts,
      // reload task data after that database write has completed.
      if (empRes?.meta?.taskSessionsSyncedIds?.length || empRes?.meta?.autoCheckedOutIds?.length) {
        [taskRes, ganttRes, projRes, statRes] = await Promise.all([
          api.getTasks(), api.getGanttItems(), api.getProjects(), api.getStats()
        ]);
      }

      if (empRes?.data) setEmployees(empRes.data);
      announceAutoCheckout(empRes);
      if (taskRes?.data) {
        setTasks(taskRes.data.tasks || []);
        setOvertimes(taskRes.data.overtimes || []);
      }
      if (projRes?.data) setProjects(projRes.data);
      if (ganttRes?.data) setGanttItems(ganttRes.data);
      if (statRes?.data) setStats(statRes.data);
    } catch (err) {
      console.error('Lỗi khi tải dữ liệu từ backend:', err);
      showToast('Đang chạy ở chế độ cục bộ hoặc chưa kết nối backend', 'info');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react/set-state-in-effect
    refreshAllData();
    deliveryViewer()
      .then(user => setViewer(user))
      .catch(() => setViewer(null));
  }, []);

  // Nhắc nghỉ trưa: người đang đăng nhập đang trong ca thường thì tới 12:00 (giờ nghỉ trưa theo utils/workSchedule.js)
  // hiện thông báo một lần mỗi ngày, ở bất kỳ trang nào. Giờ nghỉ trưa không tính giờ làm.
  useEffect(() => {
    const me = employees.find(employee => employee.id === viewer?.employeeId);
    if (!me?.isOnSite || isOvertimeShift(me.shiftType) || !isLunchTime(currentTime.getTime())) return;
    const key = `aps-lunch-reminder:${me.id}:${vnDateKey(currentTime.getTime())}`;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch { /* không lưu được thì vẫn nhắc */ }
    showToast('Tới giờ nghỉ trưa (12:00–13:30). Giờ nghỉ trưa không tính vào giờ làm; 13:30 đồng hồ task tự chạy lại.', 'info');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime, employees, viewer?.employeeId]);

  // Poll the employee endpoint while shifts are active. The backend persists
  // automatic check-out as soon as each employee reaches their daily hours.
  useEffect(() => {
    if (!employees.some(employee => employee.isOnSite && employee.checkInAt)) return undefined;
    const stopPolling = pollWhileVisible(async () => {
      try {
        const response = await api.getEmployees();
        // Lần hỏi định kỳ thường không có gì đổi: giữ nguyên mảng cũ để các trang không vẽ lại vô ích.
        if (response?.data) setEmployees(previous => JSON.stringify(previous) === JSON.stringify(response.data) ? previous : response.data);
        announceAutoCheckout(response);
        if (response?.meta?.autoCheckedOutIds?.length || response?.meta?.taskSessionsSyncedIds?.length) {
          await refreshAllData();
        }
      } catch (error) {
        console.warn('Không thể đồng bộ trạng thái ca làm:', error.message);
      }
    });
    return stopPolling;
  }, [employees]);

  // Hành động: Chuyển trạng thái điểm danh nhân sự (On-site / Vắng mặt)
  const toggleOnSite = async (id, shiftType = 'regular') => {
    try {
      const res = await api.toggleOnSite(id, shiftType);
      const employee = employees.find(item => item.id === id);
      recordActivity('employee.attendance', `${employee?.name || id}: ${res.data?.isOnSite ? 'có mặt tại văn phòng' : 'cập nhật điểm danh'}.`);
      showToast(res.message || 'Cập nhật trạng thái thành công');
      if (res.data) setEmployees(prev => prev.map(emp => emp.id === id ? { ...emp, ...res.data } : emp));
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi cập nhật trạng thái', 'error');
      return false;
    }
  };

  const toggleBreak = async (id) => {
    try {
      const res = await api.toggleBreak(id);
      showToast(res.message || 'Đã cập nhật trạng thái làm việc');
      await refreshAllData();
    } catch (err) {
      showToast(err.message || 'Lỗi khi cập nhật trạng thái nghỉ', 'error');
    }
  };

  const setActiveTask = async (id, taskId, shiftType = 'regular') => {
    try {
      const res = await api.setActiveTask(id, taskId, shiftType);
      showToast(res.message || 'Đã chuyển công việc đang thực hiện');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Không thể chuyển công việc', 'error');
      return false;
    }
  };

  // Hành động: Thêm nhân sự mới
  const addEmployee = async (employeeData) => {
    try {
      await api.createEmployee(employeeData);
      recordActivity('employee.create', `Thêm nhân sự ${employeeData.name || 'mới'}.`);
      showToast('Thêm nhân sự mới thành công');
      refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi thêm nhân sự', 'error');
      return false;
    }
  };

  // Hành động: Xóa nhân sự
  const deleteEmployee = async (id) => {
    const account = accountForEmployee(id);
    if (account) {
      showToast(`Nhân sự này gắn với tài khoản ${account.email}. Hồ sơ được quản lý từ trang Tài khoản nên không xóa riêng ở đây.`, 'error');
      return;
    }
    if (!window.confirm('Bạn có chắc chắn muốn xóa nhân sự này?')) return;
    try {
      const employee = employees.find(item => item.id === id);
      await api.deleteEmployee(id);
      recordActivity('employee.delete', `Xóa nhân sự ${employee?.name || id}.`);
      showToast('Đã xóa nhân sự thành công');
      setEmployees(prev => prev.filter(e => e.id !== id));
      await refreshAllData();
    } catch (err) {
      showToast(err.message || 'Lỗi khi xóa nhân sự', 'error');
    }
  };

  // Hành động: Thêm task phân công
  const addTask = async (taskData) => {
    try {
      await api.createTask(taskData);
      recordActivity('task.create', `Tạo công việc ${taskData.title || 'mới'}.`);
      showToast(taskData.employeeId ? 'Phân công công việc thành công' : 'Đã tạo công việc chưa phân công');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi tạo công việc', 'error');
      return false;
    }
  };

  // Hành động: Cập nhật task (tiến độ, trạng thái)
  const updateTask = async (id, data) => {
    try {
      const response = await api.updateTask(id, data);
      if (data.actualWorkloadNotes !== undefined && response?.data?.actualWorkloadNotes !== data.actualWorkloadNotes) {
        throw new Error('Máy chủ chưa hỗ trợ lưu ghi chú. Hãy khởi động lại backend rồi thử lại.');
      }
      recordActivity('task.update', `Cập nhật công việc ${tasks.find(item => item.id === id)?.title || id}.`);
      showToast('Cập nhật tiến độ thành công');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi cập nhật công việc', 'error');
      return false;
    }
  };

  // Hành động: Xóa task
  const deleteTask = async (id) => {
    if (!window.confirm('Bạn có chắc chắn muốn xóa công việc này?')) return;
    try {
      const task = tasks.find(item => item.id === id);
      await api.deleteTask(id);
      recordActivity('task.delete', `Xóa công việc ${task?.title || id}.`);
      showToast('Đã xóa công việc');
      await refreshAllData();
    } catch {
      showToast('Lỗi khi xóa công việc', 'error');
    }
  };

  // Hành động: Đăng ký tăng ca (OT)
  const addOvertime = async (otData) => {
    try {
      await api.createOvertime(otData);
      recordActivity('overtime.create', `Tạo đăng ký tăng ca cho ${otData.employeeName || 'nhân sự'}.`);
      showToast('Đã gửi đăng ký tăng ca (OT), đang chờ duyệt');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi đăng ký tăng ca', 'error');
      return false;
    }
  };

  // Hành động: Duyệt / từ chối phiếu tăng ca. Chỉ phiếu đã duyệt mới mở quyền vào ca OT.
  const reviewOvertime = async (id, status, details = {}) => {
    try {
      const res = await api.reviewOvertime(id, { status, ...details });
      recordActivity('overtime.review', `${status === 'approved' ? 'Duyệt' : 'Từ chối'} phiếu tăng ca ${id}.`);
      showToast(res.message || 'Đã cập nhật phiếu tăng ca');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Không thể cập nhật phiếu tăng ca', 'error');
      return false;
    }
  };

  const deleteOvertime = async (id) => {
    if (!window.confirm('Bạn có chắc chắn muốn xóa phiếu tăng ca này không?')) return;
    try {
      await api.deleteOvertime(id);
      recordActivity('overtime.delete', `Xóa đăng ký tăng ca ${id}.`);
      showToast('Đã xóa phiếu tăng ca');
      await refreshAllData();
    } catch (err) {
      showToast(err.message || 'Lỗi khi xóa phiếu tăng ca', 'error');
    }
  };

  // Hành động: Tạo dự án mới
  const addProject = async (projectData) => {
    try {
      const res = await api.createProject(projectData);
      recordActivity('project.create', `Tạo dự án ${projectData.name || 'mới'}.`);
      showToast('Tạo dự án mới thành công');
      await refreshAllData();
      return res.data || true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi tạo dự án', 'error');
      return false;
    }
  };

  const updateProject = async (id, projectData) => {
    try {
      await api.updateProject(id, projectData);
      const projectName = projectData.name?.trim() || projects.find(item => item.id === id)?.name || id;
      recordActivity('project.update', `Cập nhật thông tin dự án ${projectName}.`);
      showToast('\u0110\u00e3 c\u1eadp nh\u1eadt th\u00f4ng tin d\u1ef1 \u00e1n');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi cập nhật dự án', 'error');
      return false;
    }
  };

  const deleteProject = async (id) => {
    if (!window.confirm('Xóa dự án sẽ xóa hẳn toàn bộ task, Gantt, OT, ngân sách, thành viên và hồ sơ tiến độ của dự án, không hoàn tác được. Bạn có chắc chắn không?')) return false;
    try {
      const project = projects.find(item => item.id === id);
      await api.deleteProject(id);
      recordActivity('project.delete', `Xóa dự án ${project?.name || id}.`);
      showToast('Đã xóa dự án và dữ liệu liên quan');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi xóa dự án', 'error');
      return false;
    }
  };

  // Hành động: Thêm công việc vào Gantt (Tự động chèn theo WBS hoặc theo vị trí đã chọn)
  const addGanttItem = async (itemData) => {
    try {
      const res = await api.createGanttItem(itemData);
      recordActivity('gantt.create', `Thêm hạng mục ${itemData.title || itemData.code || 'mới'} vào Gantt.`);
      showToast(res.message || 'Thêm công việc vào tiến độ thành công');
      await refreshAllData();
      return res.data || true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi thêm vào Gantt', 'error');
      return false;
    }
  };

  const updateGanttItem = async (id, data) => {
    try {
      const res = await api.updateGanttItem(id, data);
      const itemTitle = ganttItems.find(item => item.id === id)?.title || id;
      recordActivity('gantt.update', Array.isArray(data.assignees)
        ? `Cập nhật người đảm nhận cho hạng mục ${itemTitle}.`
        : `Cập nhật hạng mục ${itemTitle}.`);
      showToast(res.message || 'Đã cập nhật hạng mục Gantt');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Lỗi khi cập nhật thời gian task', 'error');
      return false;
    }
  };

  // Hành động: Di chuyển công việc lên / xuống (Reorder)
  // Kéo thả task (utils/ganttRelocate.js trên máy chủ): nối lại FS, đánh số lại STT, giữ ngày.
  const relocateGanttItem = async (id, groupId, beforeId = '') => {
    try {
      const res = await api.relocateGanttItem(id, groupId, beforeId);
      const title = ganttItems.find(item => item.id === id)?.title || id;
      recordActivity('gantt.relocate', `Kéo task ${title} sang vị trí ${res.data?.code || 'mới'}.`);
      showToast(res.message || 'Đã chuyển task');
      await refreshAllData();
      return true;
    } catch (err) {
      showToast(err.message || 'Không chuyển được task', 'error');
      return false;
    }
  };

  const moveGanttItem = async (id, direction) => {
    try {
      const res = await api.moveGanttItem(id, direction);
      recordActivity('gantt.reorder', `Di chuyển hạng mục Gantt ${id} ${direction === 'up' ? 'lên' : 'xuống'}.`);
      if (res.data) {
        setGanttItems(res.data);
      } else {
        await refreshAllData();
      }
      showToast(res.message || 'Đã cập nhật thứ tự công việc');
      return true;
    } catch {
      showToast('Lỗi khi đổi thứ tự', 'error');
      return false;
    }
  };

  // Hành động: Xóa công việc khỏi Gantt
  const deleteGanttItem = async (id) => {
    const item = ganttItems.find(entry => entry.id === id);
    const confirmMessage = item?.isGroup
      ? `Bạn có chắc chắn muốn xóa mục công việc "${item.title}"? Các công việc bên trong sẽ được giữ lại và không còn thuộc mục này.`
      : 'Bạn có chắc chắn muốn xóa hạng mục này khỏi tiến độ?';
    if (!window.confirm(confirmMessage)) return false;
    try {
      await api.deleteGanttItem(id);
      recordActivity('gantt.delete', `Xóa hạng mục Gantt ${item?.title || id}.`);
      showToast('Đã xóa hạng mục khỏi biểu đồ Gantt');
      await refreshAllData();
      return true;
    } catch {
      showToast('Lỗi khi xóa hạng mục', 'error');
      return false;
    }
  };

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        activeTab,
        setActiveTab,
        workHubSection,
        workloadPeriod,
        setWorkloadPeriod,
        workloadMonth,
        setWorkloadMonth,
        workloadYear,
        setWorkloadYear,
        ganttHeaderMode,
        setGanttHeaderMode,
        fiscalYear,
        setFiscalYear,
        setWorkHubSection,
        currentTime,
        selectedDate,
        setSelectedDate,
        selectDate,
        goToPrevDay,
        goToNextDay,
        goToToday,
        ganttMonth,
        setGanttMonth: (date) => {
          if (date instanceof Date && !Number.isNaN(date.getTime())) {
            setGanttMonth(new Date(date.getFullYear(), date.getMonth(), 1));
          }
        },
        employees,
        tasks,
        overtimes,
        ganttItems,
        projects,
        stats,
        loading,
        canReviewWork: permissions.confirmWork,
        permissions,
        viewerRole,
        viewerEmployeeId: viewer?.employeeId || '',
        toast,
        showToast,
        refreshAllData,
        toggleOnSite,
        toggleBreak,
        setActiveTask,
        addEmployee,
        deleteEmployee,
        addTask,
        updateTask,
        deleteTask,
        addOvertime,
        reviewOvertime,
        deleteOvertime,
        addProject,
        updateProject,
        deleteProject,
        addGanttItem,
        updateGanttItem,
        moveGanttItem,
        relocateGanttItem,
        deleteGanttItem
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

// eslint-disable-next-line react/only-export-components
export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp phải được sử dụng bên trong AppProvider');
  }
  return context;
}
