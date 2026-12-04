import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BriefcaseBusiness, CalendarClock, ChevronDown, ChevronRight, Eye, Inbox, RefreshCw } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getCurrentUser } from '../auth/authSession';
import { deliveryApi } from '../gantt/deliveryApi';
import { isTaskAssignedTo, resolveEmployee } from '../auth/personalWork';
import { formatDateVi } from '../../utils/date';
import { localDateKey, matchesEmployee } from '../../utils/shift';
import { buildMyWorkItems, compareMyWorkItems, myWorkSummary } from './myWork';
import './MyWorkPage.css';
import { useCanEdit } from '../../components/AccessScope';
import { pollWhileVisible } from '../../utils/polling.js';

// Ngày bắt đầu của chính người dùng: ưu tiên khoảng phân công riêng, sau đó mới tới ngày của task.
function assignmentStartFor(task, employee) {
  const assignment = (task.assignees || []).find(entry => matchesEmployee(entry, employee));
  return String(assignment?.startDate || task.startDate || '').slice(0, 10);
}

const FILTERS = [
  { value: 'all', label: 'Tất cả' },
  { value: 'urgent', label: 'Quá hạn / hôm nay' },
  { value: 'upcoming', label: 'Sắp đến hạn' },
  { value: 'following', label: 'Theo dõi' },
];

export default function MyWorkPage() {
  const { tasks, employees, projects, currentTime, setActiveTab, selectDate, goToToday, refreshAllData, loading, setActiveTask, showToast, permissions } = useApp();
  // Ma trận: X ở "Việc của tôi" = chỉ xem; nút "Làm" (chọn việc, vào ca) thành "Mở" chỉ để xem chi tiết.
  const myWorkEditable = useCanEdit('work-hub.my-work');
  const [filter, setFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [user] = useState(() => getCurrentUser());
  const myEmployee = useMemo(() => resolveEmployee(user, employees), [user, employees]);
  const todayKey = localDateKey(currentTime);
  const [workflow, setWorkflow] = useState({ revision: 0, notifications: [] });
  const taskItems = useMemo(
    () => buildMyWorkItems({ tasks, employees, projects, now: currentTime, user }),
    [tasks, employees, projects, currentTime, user]
  );
  useEffect(() => {
    let active = true;
    const load = () => deliveryApi.notifications()
      .then(response => { if (active) setWorkflow(response.data || { revision: 0, notifications: [] }); })
      .catch(() => {});
    load();
    const stopPolling = pollWhileVisible(load);
    return () => { active = false; stopPolling(); };
  }, []);
  const items = useMemo(() => {
    const workflowItems = (workflow.notifications || []).map(notification => {
      const title = String(notification.title || 'Việc cần xử lý');
      const normalized = title.toLocaleLowerCase('vi');
      const bucket = /quá hạn|chờ duyệt quá|bất thường/.test(normalized)
        ? 'urgent'
        : /dưới 24|dưới 72|sắp|trước \d/.test(normalized) ? 'upcoming' : 'following';
      return {
        id: `workflow:${notification.id}`,
        recordId: notification.id,
        type: 'workflow',
        title,
        projectId: notification.projectId || '',
        projectName: projects.find(project => project.id === notification.projectId)?.name || 'Việc chung / chưa gắn dự án',
        dueAt: String(notification.at || '').slice(0, 10),
        bucket,
        dueLabel: bucket === 'urgent' ? 'Cần xử lý ngay' : bucket === 'upcoming' ? 'Sắp đến hạn' : 'Theo dõi',
        page: notification.page === 'finance' ? 'director-overview' : notification.page || 'director-overview',
        readAt: notification.readAt,
      };
    });
    return [...workflowItems, ...taskItems].sort((left, right) => {
      const rank = { urgent: 0, upcoming: 1, following: 2 };
      return rank[left.bucket] - rank[right.bucket] || compareMyWorkItems(left, right);
    });
  }, [workflow.notifications, taskItems, projects]);
  // Nhóm theo dự án: việc không gắn dự án vào nhóm "Việc chung / chưa gắn dự án".
  const projectKey = item => item.projectId || 'company';
  const projectOptions = useMemo(() => {
    const map = new Map();
    items.forEach(item => {
      const key = projectKey(item);
      if (!map.has(key)) map.set(key, { key, name: item.projectName || 'Việc chung / chưa gắn dự án', count: 0 });
      map.get(key).count += 1;
    });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [items]);
  const projectItems = projectFilter === 'all' ? items : items.filter(item => projectKey(item) === projectFilter);
  const summary = useMemo(() => myWorkSummary(projectItems), [projectItems]);
  const visibleItems = filter === 'all' ? projectItems : projectItems.filter(item => item.bucket === filter);
  // Thứ tự nhóm: nhiều việc quá hạn trước, rồi nhiều việc sắp đến hạn, rồi theo tên. Trong nhóm giữ thứ tự hạn.
  const groups = useMemo(() => {
    const map = new Map();
    visibleItems.forEach(item => {
      const key = projectKey(item);
      if (!map.has(key)) map.set(key, { key, name: item.projectName || 'Việc chung / chưa gắn dự án', items: [], urgent: 0, upcoming: 0 });
      const group = map.get(key);
      group.items.push(item);
      if (item.bucket === 'urgent') group.urgent += 1;
      if (item.bucket === 'upcoming') group.upcoming += 1;
    });
    return [...map.values()].sort((a, b) => b.urgent - a.urgent || b.upcoming - a.upcoming || a.name.localeCompare(b.name, 'vi'));
  }, [visibleItems]);
  const toggleGroup = key => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const openItem = async (item) => {
    if (item.type === 'workflow') {
      try {
        await deliveryApi.mutateOperations({ action: 'notificationRead', id: item.recordId, revision: workflow.revision });
        const response = await deliveryApi.notifications();
        setWorkflow(response.data || { revision: workflow.revision, notifications: [] });
      } catch {
        // Điều hướng vẫn tiếp tục; lần đồng bộ kế tiếp sẽ cập nhật trạng thái đã đọc.
      }
      if (item.page === 'gantt') sessionStorage.setItem('aps_report_link', JSON.stringify({ projectId: item.projectId, tab: 'gantt' }));
      setActiveTab(item.page);
      return;
    }
    const openTaskDetail = () => {
      sessionStorage.setItem('aps-focus-task-id', item.recordId);
      const selectedKey = todayKey >= item.startDate && (!item.dueAt || todayKey <= item.dueAt)
        ? todayKey
        : item.startDate || item.dueAt;
      if (selectedKey) {
        const [year, month, day] = selectedKey.split('-').map(Number);
        selectDate(new Date(year, month - 1, day));
      }
      setActiveTab('tasks');
    };

    const task = tasks.find(record => record.id === item.recordId);
    if (!task || !myWorkEditable) { openTaskDetail(); return; }
    // Người làm: chính mình nếu được giao task; Quản trị / Quản lý (có quyền điểm danh hộ) bấm "Làm" cho việc của người khác
    // thì xét người được giao: ưu tiên người đang ở văn phòng, nếu không thì người đầu tiên đã tới ngày làm.
    const assigned = employees.filter(employee => isTaskAssignedTo(task, employee));
    const self = myEmployee && assigned.some(employee => employee.id === myEmployee.id);
    const startedToday = employee => { const key = assignmentStartFor(task, employee); return !key || todayKey >= key; };
    const worker = self ? myEmployee : permissions.superviseAttendance
      ? assigned.find(employee => employee.isOnSite && !employee.isOnBreak && startedToday(employee)) || assigned.find(startedToday) || assigned[0]
      : null;
    if (!worker) { openTaskDetail(); return; }
    const who = self ? 'Bạn' : worker.name;

    const startKey = assignmentStartFor(task, worker);
    if (startKey && todayKey < startKey) {
      showToast(`Task “${task.title}” của ${self ? 'bạn' : worker.name} bắt đầu từ ${formatDateVi(startKey)}. Chưa đến ngày thực hiện.`, 'info');
      return;
    }

    // Đã ở văn phòng và đang làm đúng task này → sang trang Công việc (đồng hồ đang chạy).
    if (worker.activeTaskId === task.id && worker.isOnSite && !worker.isOnBreak) {
      openTaskDetail();
      return;
    }

    // Chưa vào văn phòng / đang tạm nghỉ → chọn sẵn task rồi sang Thành viên; vào ca xong tự quay về trang Công việc.
    if (!worker.isOnSite || worker.isOnBreak) {
      if (worker.activeTaskId !== task.id && !(await setActiveTask(worker.id, task.id, worker.shiftType || 'regular'))) return;
      sessionStorage.setItem('aps-focus-employee-id', worker.id);
      sessionStorage.setItem('aps-pending-start', JSON.stringify({ employeeId: worker.id, taskId: task.id, at: Date.now() }));
      goToToday();
      setActiveTab('hr');
      showToast(worker.isOnBreak
        ? `Đã chọn task. ${who} đang tạm nghỉ — nhấn “Tiếp tục” để bắt đầu tính giờ.`
        : `Đã chọn task. Nhấn “Vào văn phòng” cho ${self ? 'bạn' : worker.name} để bắt đầu tính giờ.`, 'info');
      return;
    }

    // Đã ở văn phòng nhưng đang làm task khác → hỏi chuyển task, rồi sang trang Công việc.
    if (worker.activeTaskId && worker.activeTaskId !== task.id) {
      const currentTitle = worker.activeTaskTitle || tasks.find(record => record.id === worker.activeTaskId)?.title || 'task hiện tại';
      if (!window.confirm(`${who} đang làm “${currentTitle}”. Tạm dừng task này và chuyển sang “${task.title}”?`)) return;
    }
    if (await setActiveTask(worker.id, task.id, worker.shiftType || 'regular')) openTaskDetail();
  };

  const renderRow = item => {
    const isCurrent = item.type === 'task' && myEmployee?.activeTaskId === item.recordId && myEmployee.isOnSite && !myEmployee.isOnBreak;
    // Chưa tới ngày bắt đầu (của chính mình nếu được giao, nếu không thì của task): ẩn nút Làm.
    const task = item.type === 'task' ? tasks.find(record => record.id === item.recordId) : null;
    const startKey = task && myEmployee && isTaskAssignedTo(task, myEmployee) ? assignmentStartFor(task, myEmployee) : item.startDate || '';
    const notStarted = item.type === 'task' && startKey && todayKey < startKey;
    return (
      <div className="my-work-row" role="row" key={item.id}>
        <span role="cell"><span className={`my-work-due ${item.bucket}`}>{item.dueLabel}</span></span>
        <span role="cell" className={`my-work-title ${item.readAt ? 'is-read' : ''}`}>
          <BriefcaseBusiness size={15} />{item.title}
          {item.delivery && (
            <span className={`my-work-status level-${item.delivery.level}`} title="Trạng thái theo trang Dự án">
              {item.delivery.level}% · {item.delivery.label}{item.delivery.awaitingConfirmation ? ' · chờ xác nhận' : ''}
            </span>
          )}
          {isCurrent && <span className="my-work-status is-current">Đang tính giờ</span>}
        </span>
        <span role="cell" className="my-work-project">{item.projectName}</span>
        <span role="cell">{notStarted
          ? <span className="my-work-not-started" title={`Task bắt đầu từ ${formatDateVi(startKey)}`}>Bắt đầu {startKey.slice(8, 10)}/{startKey.slice(5, 7)}</span>
          : <button type="button" className="my-work-action" onClick={() => openItem(item)}>{isCurrent || item.type === 'workflow' || !myWorkEditable ? 'Mở' : 'Làm'} <ArrowRight size={14} /></button>}</span>
      </div>
    );
  };

  return (
    <div className="my-work-page">
      <section className="my-work-summary" aria-label="Tổng hợp việc của tôi">
        <button type="button" className={filter === 'urgent' ? 'is-selected urgent' : 'urgent'} onClick={() => setFilter('urgent')}>
          <span>Quá hạn / hôm nay</span><strong>{summary.urgent}</strong>
        </button>
        <button type="button" className={filter === 'upcoming' ? 'is-selected upcoming' : 'upcoming'} onClick={() => setFilter('upcoming')}>
          <span>Sắp đến hạn</span><strong>{summary.upcoming}</strong>
        </button>
        <button type="button" className={filter === 'following' ? 'is-selected following' : 'following'} onClick={() => setFilter('following')}>
          <span>Theo dõi</span><strong>{summary.following}</strong>
        </button>
      </section>

      <section className="my-work-card">
        <div className="my-work-table" role="table" aria-label="Danh sách việc cần xử lý">
          <div className="my-work-row my-work-head" role="row">
            <span role="columnheader">Hạn</span>
            <span role="columnheader">Việc</span>
            <span role="columnheader">Dự án</span>
            <span role="columnheader" className="my-work-header-actions">
              <button type="button" className="my-work-reload" onClick={refreshAllData} disabled={loading} title="Đồng bộ dữ liệu mới nhất">
                <RefreshCw className={loading ? 'is-spinning' : ''} size={16} />
                Tải lại
              </button>
              <select value={projectFilter} onChange={event => setProjectFilter(event.target.value)} aria-label="Lọc việc theo dự án" className="my-work-project-filter">
                <option value="all">Dự án</option>
                {projectOptions.map(option => <option key={option.key} value={option.key}>{option.name} ({option.count})</option>)}
              </select>
              <select value={filter} onChange={event => setFilter(event.target.value)} aria-label="Lọc việc theo hạn">
                {FILTERS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </span>
          </div>
          {groups.map(group => {
            const isCollapsed = collapsed.has(group.key);
            return (
              <div className="my-work-group" role="rowgroup" key={group.key}>
                <button type="button" className="my-work-group-head" onClick={() => toggleGroup(group.key)} aria-expanded={!isCollapsed}>
                  {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  <strong title={group.name}>{group.name}</strong>
                  <span className="my-work-group-count">{group.items.length} việc</span>
                  {group.urgent > 0 && <span className="my-work-group-count urgent">{group.urgent} quá hạn / hôm nay</span>}
                  {group.upcoming > 0 && <span className="my-work-group-count upcoming">{group.upcoming} sắp đến hạn</span>}
                </button>
                {!isCollapsed && group.items.map(renderRow)}
              </div>
            );
          })}
          {!visibleItems.length && (
            <div className="my-work-empty">
              <Inbox size={30} />
              <strong>Chưa có việc trong nhóm này</strong>
              <span>Dữ liệu sẽ tự cập nhật khi có công việc mới hoặc ngày hạn thay đổi.</span>
            </div>
          )}
        </div>

        <footer>
          <span><CalendarClock size={15} /> Quá hạn được ưu tiên trước; quá 2 ngày cần báo cấp trên.</span>
          <span><Eye size={15} /> Dùng cùng dữ liệu công việc hiện tại.</span>
        </footer>
      </section>
    </div>
  );
}
