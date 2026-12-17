'use strict';

/* ============================================================================
 * PHẦN 1: STORE (State + Load/Save localStorage + Import/Export + Seed)
 * ============================================================================ */

const STORAGE_KEY = 'selfstudy_v1';
const STUDY_DAY_OFFSET_MS = 4 * 3600 * 1000;
const STREAK_MIN_SEC = 30 * 60; // 30:00 = 1800s

function generateId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (_) {
    // Fallback below
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createDefaultTimerState() {
  const defaultMs = 25 * 60 * 1000;
  return {
    mode: 'study',
    studyPreset: 25,
    studyCustomMin: 25,
    breakPreset: 5,
    breakCustomMin: 5,
    status: 'idle', // 'idle' | 'running' | 'paused'
    totalSimMs: defaultMs,
    remainingSimMs: defaultMs,
    accumulatedSimMs: 0,
    startedAt: null,
    lastResumedAt: null,
    endAt: null,
    speedFactor: 1,
    sessionTaskId: null,
    sessionTaskName: 'Học tự do'
  };
}

function createDefaultStore(nowTs = Date.now()) {
  return {
    version: 1,
    sessions: [],
    tasks: [],
    plans: {},
    docGroups: [],
    breakCount: {
      dayKey: studyDayKey(nowTs),
      count: 0
    },
    timerState: createDefaultTimerState(),
    settings: {
      activeTaskId: null,
      fastMode: false,
      updatedAt: 0
    }
  };
}

function normalizeTimerState(raw) {
  const def = createDefaultTimerState();
  if (!raw || typeof raw !== 'object') return def;

  const mode = raw.mode === 'break' ? 'break' : 'study';
  const studyPreset = [25, 30, 45, 'custom'].includes(raw.studyPreset) ? raw.studyPreset : 25;
  const breakPreset = [5, 10, 15, 'custom'].includes(raw.breakPreset) ? raw.breakPreset : 5;
  const studyCustomMin = clampMinutes(raw.studyCustomMin, 25);
  const breakCustomMin = clampMinutes(raw.breakCustomMin, 5);
  const status = ['idle', 'running', 'paused'].includes(raw.status) ? raw.status : 'idle';
  const selectedMin = mode === 'study'
    ? (studyPreset === 'custom' ? studyCustomMin : studyPreset)
    : (breakPreset === 'custom' ? breakCustomMin : breakPreset);
  const fallbackMs = selectedMin * 60 * 1000;

  return {
    mode,
    studyPreset,
    studyCustomMin,
    breakPreset,
    breakCustomMin,
    status,
    totalSimMs: Number.isFinite(raw.totalSimMs) && raw.totalSimMs > 0 ? raw.totalSimMs : fallbackMs,
    remainingSimMs: Number.isFinite(raw.remainingSimMs) && raw.remainingSimMs >= 0 ? raw.remainingSimMs : fallbackMs,
    accumulatedSimMs: Number.isFinite(raw.accumulatedSimMs) && raw.accumulatedSimMs >= 0 ? raw.accumulatedSimMs : 0,
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
    lastResumedAt: Number.isFinite(raw.lastResumedAt) ? raw.lastResumedAt : null,
    endAt: Number.isFinite(raw.endAt) ? raw.endAt : null,
    speedFactor: raw.speedFactor === 60 ? 60 : 1,
    sessionTaskId: typeof raw.sessionTaskId === 'string' ? raw.sessionTaskId : null,
    sessionTaskName: typeof raw.sessionTaskName === 'string' && raw.sessionTaskName.trim()
      ? raw.sessionTaskName.trim()
      : 'Học tự do'
  };
}

function normalizeStore(raw, nowTs = Date.now()) {
  const base = createDefaultStore(nowTs);
  if (!raw || typeof raw !== 'object') return base;

  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .filter((s) => s && typeof s === 'object' && Number.isFinite(s.startedAt) && Number.isFinite(s.durationSec) && s.durationSec > 0)
        .map((s) => ({
          id: typeof s.id === 'string' && s.id ? s.id : generateId(),
          startedAt: Math.round(s.startedAt),
          durationSec: Math.round(s.durationSec),
          taskId: typeof s.taskId === 'string' ? s.taskId : null,
          taskName: typeof s.taskName === 'string' && s.taskName.trim() ? s.taskName.trim() : 'Học tự do',
          updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : s.startedAt
        }))
    : [];

  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks
        .filter((t) => t && typeof t === 'object' && typeof t.name === 'string' && t.name.trim())
        .map((t) => ({
          id: typeof t.id === 'string' && t.id ? t.id : generateId(),
          name: t.name.trim().slice(0, 120),
          completed: Boolean(t.completed),
          estimatedHours: Number.isFinite(Number(t.estimatedHours)) && Number(t.estimatedHours) > 0
            ? Number(t.estimatedHours)
            : null,
          createdAt: Number.isFinite(t.createdAt) ? t.createdAt : nowTs,
          updatedAt: Number.isFinite(t.updatedAt) ? t.updatedAt : (Number.isFinite(t.createdAt) ? t.createdAt : nowTs)
        }))
    : [];

  const plans = {};
  if (raw.plans && typeof raw.plans === 'object' && !Array.isArray(raw.plans)) {
    for (const [key, val] of Object.entries(raw.plans)) {
      if (!val || typeof val !== 'object') continue;
      plans[key] = {
        title: typeof val.title === 'string' ? val.title.slice(0, 120) : '',
        targetHours: Number.isFinite(Number(val.targetHours)) && Number(val.targetHours) > 0
          ? Number(val.targetHours)
          : 0,
        updatedAt: Number.isFinite(val.updatedAt) ? val.updatedAt : 0
      };
    }
  }

  const docGroups = Array.isArray(raw.docGroups)
    ? raw.docGroups
        .filter((g) => g && typeof g === 'object' && typeof g.name === 'string' && g.name.trim())
        .map((g) => ({
          id: typeof g.id === 'string' && g.id ? g.id : generateId(),
          name: g.name.trim().slice(0, 80),
          updatedAt: Number.isFinite(g.updatedAt) ? g.updatedAt : nowTs,
          links: Array.isArray(g.links)
            ? g.links
                .filter((l) => l && typeof l === 'object' && typeof l.url === 'string' && normalizeAndValidateUrl(l.url).valid)
                .map((l) => {
                  const parsed = normalizeAndValidateUrl(l.url);
                  return {
                    id: typeof l.id === 'string' && l.id ? l.id : generateId(),
                    title: typeof l.title === 'string' && l.title.trim() ? l.title.trim().slice(0, 120) : parsed.hostname,
                    url: parsed.url,
                    updatedAt: Number.isFinite(l.updatedAt) ? l.updatedAt : nowTs
                  };
                })
            : []
        }))
    : [];

  const currentDay = studyDayKey(nowTs);
  let breakCount = { dayKey: currentDay, count: 0 };
  if (raw.breakCount && typeof raw.breakCount === 'object' && raw.breakCount.dayKey === currentDay) {
    breakCount.count = Number.isFinite(raw.breakCount.count) && raw.breakCount.count >= 0
      ? Math.floor(raw.breakCount.count)
      : 0;
  }

  const activeTaskIdRaw = raw.settings && typeof raw.settings.activeTaskId === 'string'
    ? raw.settings.activeTaskId
    : null;
  const activeTaskExists = activeTaskIdRaw && tasks.some((t) => t.id === activeTaskIdRaw);

  return {
    version: 1,
    sessions,
    tasks,
    plans,
    docGroups,
    breakCount,
    timerState: normalizeTimerState(raw.timerState),
    settings: {
      activeTaskId: activeTaskExists ? activeTaskIdRaw : null,
      fastMode: Boolean(raw.settings && raw.settings.fastMode),
      updatedAt: raw.settings && Number.isFinite(raw.settings.updatedAt) ? raw.settings.updatedAt : 0
    }
  };
}

function loadStore() {
  try {
    const rawText = localStorage.getItem(STORAGE_KEY);
    if (!rawText) return createDefaultStore();
    const parsed = JSON.parse(rawText);
    return normalizeStore(parsed);
  } catch (err) {
    console.warn('Không thể đọc localStorage:', err);
    return createDefaultStore();
  }
}

function saveStore() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch (err) {
    console.warn('Không thể lưu localStorage:', err);
    return false;
  }
}

let store = loadStore();

const uiState = {
  viewYear: null,
  viewMonth: null, // 0-indexed (0..11)
  expandedTaskId: null,
  isQuickTaskOpen: false,
  isAddGroupOpen: false,
  renamingGroupId: null,
  addingLinkGroupId: null,
  docFormErrorByGroup: {},
  isPlansExpanded: false, // Collapsed by default
  dayDetailKey: null,
  openPeriod: null,
  pendingImportData: null,
  pendingConfirmAction: null,
  lastObservedStudyDayKey: studyDayKey(Date.now()),
  isFocusMode: false
};

function syncViewMonthToToday(nowTs = Date.now()) {
  const parts = studyDayKey(nowTs).split('-').map(Number);
  uiState.viewYear = parts[0];
  uiState.viewMonth = parts[1] - 1;
}
syncViewMonthToToday();

function syncBreakCountDay(nowTs = Date.now()) {
  const todayKey = studyDayKey(nowTs);
  if (store.breakCount.dayKey !== todayKey) {
    store.breakCount = { dayKey: todayKey, count: 0 };
    saveStore();
  }
}

function validateImportPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, reason: 'File JSON không phải đối tượng hợp lệ.' };
  }
  const hasAnyCollection = Array.isArray(raw.sessions) ||
    Array.isArray(raw.tasks) ||
    (raw.plans && typeof raw.plans === 'object' && !Array.isArray(raw.plans)) ||
    Array.isArray(raw.docGroups);

  if (!hasAnyCollection) {
    return { valid: false, reason: 'Cấu trúc file không khớp định dạng SelfStudy.' };
  }
  if (raw.sessions !== undefined && !Array.isArray(raw.sessions)) {
    return { valid: false, reason: 'Trường sessions phải là danh sách.' };
  }
  if (raw.tasks !== undefined && !Array.isArray(raw.tasks)) {
    return { valid: false, reason: 'Trường tasks phải là danh sách.' };
  }
  if (raw.plans !== undefined && (!raw.plans || typeof raw.plans !== 'object' || Array.isArray(raw.plans))) {
    return { valid: false, reason: 'Trường plans phải là đối tượng.' };
  }
  if (raw.docGroups !== undefined && !Array.isArray(raw.docGroups)) {
    return { valid: false, reason: 'Trường docGroups phải là danh sách.' };
  }
  const normalized = normalizeStore(raw);
  return { valid: true, data: normalized };
}

function mergeArrayById(localArr, incomingArr, getTime) {
  const map = new Map();
  for (const item of localArr) {
    map.set(item.id, item);
  }
  for (const item of incomingArr) {
    const existing = map.get(item.id);
    if (!existing || getTime(item) >= getTime(existing)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function mergeDocGroups(localGroups, incomingGroups) {
  const map = new Map();
  for (const g of localGroups) {
    map.set(g.id, {
      ...g,
      links: [...g.links]
    });
  }
  for (const g of incomingGroups) {
    const existing = map.get(g.id);
    if (!existing) {
      map.set(g.id, { ...g, links: [...g.links] });
    } else {
      const useIncomingMeta = (g.updatedAt || 0) >= (existing.updatedAt || 0);
      map.set(g.id, {
        id: existing.id,
        name: useIncomingMeta ? g.name : existing.name,
        updatedAt: Math.max(existing.updatedAt || 0, g.updatedAt || 0),
        links: mergeArrayById(existing.links, g.links, (l) => l.updatedAt || 0)
      });
    }
  }
  return Array.from(map.values());
}

function applyImportData(incoming, mode) {
  const nowTs = Date.now();
  if (mode === 'overwrite') {
    store = normalizeStore({
      ...incoming,
      timerState: store.timerState // Keep current running/idle timer or replace if idle
    }, nowTs);
    if (store.timerState.status === 'idle') {
      store.timerState = normalizeTimerState(incoming.timerState);
    }
  } else {
    // Merge mode (default)
    const mergedSessions = mergeArrayById(
      store.sessions,
      incoming.sessions,
      (s) => s.updatedAt || s.startedAt || 0
    ).sort((a, b) => a.startedAt - b.startedAt);

    const mergedTasks = mergeArrayById(
      store.tasks,
      incoming.tasks,
      (t) => t.updatedAt || t.createdAt || 0
    );

    const mergedPlans = { ...store.plans };
    for (const [key, val] of Object.entries(incoming.plans)) {
      const existing = mergedPlans[key];
      if (!existing || (val.updatedAt || 0) >= (existing.updatedAt || 0)) {
        mergedPlans[key] = val;
      }
    }

    const mergedDocGroups = mergeDocGroups(store.docGroups, incoming.docGroups);
    const todayKey = studyDayKey(nowTs);
    const mergedBreakCount = {
      dayKey: todayKey,
      count: Math.max(
        store.breakCount.dayKey === todayKey ? store.breakCount.count : 0,
        incoming.breakCount.dayKey === todayKey ? incoming.breakCount.count : 0
      )
    };

    store.sessions = mergedSessions;
    store.tasks = mergedTasks;
    store.plans = mergedPlans;
    store.docGroups = mergedDocGroups;
    store.breakCount = mergedBreakCount;
    if (store.settings.activeTaskId && !store.tasks.some((t) => t.id === store.settings.activeTaskId)) {
      store.settings.activeTaskId = null;
    }
  }
  saveStore();
}

function buildSampleData(nowTs = Date.now()) {
  const todayKey = studyDayKey(nowTs);
  const weekKey = getWeekKeyFromDayKey(todayKey);
  const monthKey = getMonthKeyFromDayKey(todayKey);
  const yearKey = getYearKeyFromDayKey(todayKey);

  const tasks = [
    { id: generateId(), name: 'Giải tích & Đại số', completed: false, estimatedHours: 24, createdAt: nowTs - 29 * 86400000, updatedAt: nowTs },
    { id: generateId(), name: 'Lập trình Web & DOM', completed: false, estimatedHours: 18, createdAt: nowTs - 25 * 86400000, updatedAt: nowTs },
    { id: generateId(), name: 'Tiếng Anh học thuật', completed: false, estimatedHours: 15, createdAt: nowTs - 20 * 86400000, updatedAt: nowTs },
    { id: generateId(), name: 'Cấu trúc dữ liệu', completed: true, estimatedHours: 12, createdAt: nowTs - 28 * 86400000, updatedAt: nowTs }
  ];

  // Pattern spanning ~30 days covering all 4 color levels (L1-L4) + unachieved days
  const levelTargetsMin = [
    0, 45, 110, 200, 320, 95, 20,
    40, 130, 210, 340, 0, 55, 100,
    190, 310, 75, 15, 50, 145, 225,
    330, 95, 185, 45, 120, 215, 315,
    95, 225 // yesterday & today
  ];

  const sessions = [];
  for (let i = 0; i < levelTargetsMin.length; i++) {
    const offset = i - (levelTargetsMin.length - 1); // -29 .. 0
    const dKey = shiftDayKey(todayKey, offset);
    const totalMin = levelTargetsMin[i];
    if (totalMin <= 0) continue;

    // Distribute across Sáng (08:30), Chiều (14:15), Tối (20:00 or 01:30 next calendar morning)
    const parts = totalMin >= 180
      ? [0.35, 0.30, 0.35]
      : totalMin >= 90
        ? [0.40, 0.35, 0.25]
        : totalMin >= 40
          ? [0.55, 0.45, 0]
          : [1, 0, 0];

    const slotConfigs = [
      { ratio: parts[0], dayOffset: 0, hour: 8, min: 30 },
      { ratio: parts[1], dayOffset: 0, hour: 14, min: 15 },
      { ratio: parts[2], dayOffset: i % 5 === 0 ? 1 : 0, hour: i % 5 === 0 ? 1 : 20, min: i % 5 === 0 ? 30 : 10 }
    ];

    let remaining = totalMin;
    slotConfigs.forEach((slot, idx) => {
      if (slot.ratio <= 0) return;
      const mins = idx === 2 || (idx === 1 && parts[2] === 0)
        ? remaining
        : Math.max(15, Math.round(totalMin * slot.ratio));
      remaining = Math.max(0, remaining - mins);
      if (mins <= 0) return;

      const targetKey = shiftDayKey(dKey, slot.dayOffset);
      const [y, m, d] = targetKey.split('-').map(Number);
      const startTs = new Date(y, m - 1, d, slot.hour, slot.min, 0, 0).getTime();

      // Avoid future timestamps on today
      const safeStartTs = startTs > nowTs ? nowTs - (3600000 * (3 - idx)) : startTs;
      const task = tasks[(i + idx) % tasks.length];
      sessions.push({
        id: generateId(),
        startedAt: safeStartTs,
        durationSec: mins * 60,
        taskId: task.id,
        taskName: task.name,
        updatedAt: safeStartTs + mins * 60000
      });
    });
  }

  sessions.sort((a, b) => a.startedAt - b.startedAt);

  const plans = {
    [weekKey]: { title: 'Hoàn thành bài tập lớn & ôn thi', targetHours: 20, updatedAt: nowTs },
    [monthKey]: { title: 'Duy trì nhịp học ổn định mỗi ngày', targetHours: 80, updatedAt: nowTs },
    [yearKey]: { title: 'Chinh phục mục tiêu học thuật 2026', targetHours: 700, updatedAt: nowTs }
  };
  const [curYear, curMonth] = todayKey.split('-').map(Number);
  const curWeekNum = weekOfMonth(Number(todayKey.split('-')[2]));
  if (curWeekNum > 1) {
    plans[`${curYear}-${pad2(curMonth)}-W1`] = { title: 'Khởi động tuần đầu tháng', targetHours: 15, updatedAt: nowTs };
  }

  const docGroups = [
    {
      id: generateId(),
      name: 'Môn A · Toán & Thuật toán',
      updatedAt: nowTs,
      links: [
        { id: generateId(), title: 'Thư mục bài giảng & đề thi', url: 'https://drive.google.com/drive/my-drive', updatedAt: nowTs },
        { id: generateId(), title: 'Ghi chú ôn tập chương 1–5', url: 'https://www.onenote.com/notebooks', updatedAt: nowTs }
      ]
    },
    {
      id: generateId(),
      name: 'Môn B · Lập trình & Dự án',
      updatedAt: nowTs,
      links: [
        { id: generateId(), title: 'Repo mã nguồn thực hành', url: 'https://github.com/explore', updatedAt: nowTs },
        { id: generateId(), title: 'Playlist bài giảng chuyên sâu', url: 'https://www.youtube.com/', updatedAt: nowTs }
      ]
    },
    {
      id: generateId(),
      name: 'Tài liệu chung',
      updatedAt: nowTs,
      links: [
        { id: generateId(), title: 'Cổng học liệu LMS trường', url: 'https://lms.example.edu.vn/', updatedAt: nowTs },
        { id: generateId(), title: 'Kho lưu trữ OneDrive', url: 'https://onedrive.live.com/', updatedAt: nowTs }
      ]
    }
  ];

  return {
    sessions,
    tasks,
    plans,
    docGroups,
    activeTaskId: tasks[0].id
  };
}

/* ============================================================================
 * PHẦN 2: HÀM THUẦN ĐỂ TÍNH TOÁN (Pure Time, Streak, Progress & URL Rules)
 * ============================================================================ */

function pad2(n) {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}

function clampMinutes(val, fallback) {
  const num = Math.round(Number(val));
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(180, num);
}

/**
 * Ngày học đổi lúc 04:00: studyDayKey(ts) = ngày địa phương của (ts - 4 giờ), dạng YYYY-MM-DD
 */
function studyDayKey(ts) {
  const d = new Date(ts - STUDY_DAY_OFFSET_MS);
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
}

/**
 * Buổi tính theo GIỜ BẮT ĐẦU phiên:
 * Sáng [04:00, 13:00), Chiều [13:00, 18:00), Tối [18:00, 04:00 hôm sau)
 */
function getStudyPeriod(startedAt) {
  const h = new Date(startedAt).getHours();
  if (h >= 4 && h < 13) return 'morning';
  if (h >= 13 && h < 18) return 'afternoon';
  return 'evening';
}

function shiftDayKey(dayKey, deltaDays) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Tuần trong tháng theo ngày học (mốc 04:00):
 * T1 = 1–7, T2 = 8–14, T3 = 15–21, T4 = 22–28, T5 = 29–cuối tháng
 * Khóa lưu kế hoạch tuần: YYYY-MM-W# (VD: 2026-12-W3)
 */
function weekOfMonth(day) {
  return Math.floor((day - 1) / 7) + 1;
}

function getWeekKeyFromDayKey(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return `${y}-${pad2(m)}-W${weekOfMonth(d)}`;
}

function getWeeksInMonthMeta(year, month1Based) {
  const daysInMonth = new Date(year, month1Based, 0).getDate();
  const ranges = [
    { weekNum: 1, startDay: 1, endDay: 7 },
    { weekNum: 2, startDay: 8, endDay: 14 },
    { weekNum: 3, startDay: 15, endDay: 21 },
    { weekNum: 4, startDay: 22, endDay: 28 }
  ];
  if (daysInMonth >= 29) {
    ranges.push({ weekNum: 5, startDay: 29, endDay: daysInMonth });
  }
  const mm = pad2(month1Based);
  return ranges.map((r) => ({
    ...r,
    key: `${year}-${mm}-W${r.weekNum}`,
    label: r.startDay === r.endDay
      ? `T${r.weekNum} · ${r.startDay}/${mm}`
      : `T${r.weekNum} · ${r.startDay}–${r.endDay}/${mm}`
  }));
}

function getMonthKeyFromDayKey(dayKey) {
  return dayKey.slice(0, 7);
}

function getYearKeyFromDayKey(dayKey) {
  return dayKey.slice(0, 4);
}

/**
 * Mức màu streak theo tổng giây học Study trong ngày:
 * <30p = 0, >=30p = L1, >=90p = L2, >=180p = L3, >=300p = L4
 */
function getStreakLevel(totalSec) {
  if (totalSec >= 300 * 60) return 4;
  if (totalSec >= 180 * 60) return 3;
  if (totalSec >= 90 * 60) return 2;
  if (totalSec >= 30 * 60) return 1;
  return 0;
}

function buildDailyStudyMap(sessions) {
  const map = new Map();
  for (const s of sessions) {
    const key = studyDayKey(s.startedAt);
    map.set(key, (map.get(key) || 0) + s.durationSec);
  }
  return map;
}

/**
 * Streak hiện tại: số ngày đạt liên tiếp tính đến hôm nay.
 * Nếu hôm nay chưa đạt thì vẫn tính đến hôm qua (chỉ đứt khi qua 04:00 ngày kế mà vẫn chưa đạt).
 */
function calculateCurrentStreak(dailySecMap, nowTs = Date.now()) {
  const todayKey = studyDayKey(nowTs);
  const todaySec = dailySecMap.get(todayKey) || 0;
  let cursorKey = todaySec >= STREAK_MIN_SEC ? todayKey : shiftDayKey(todayKey, -1);
  let streak = 0;

  // Guard max 4000 iterations (~11 years)
  for (let i = 0; i < 4000; i++) {
    const sec = dailySecMap.get(cursorKey) || 0;
    if (sec >= STREAK_MIN_SEC) {
      streak++;
      cursorKey = shiftDayKey(cursorKey, -1);
    } else {
      break;
    }
  }
  return streak;
}

function formatHMS(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

function formatDurationText(totalSec) {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec === 0) return '0 phút';
  if (sec < 60) return `${sec} giây`;
  const totalMin = Math.floor(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} phút`;
  if (m === 0) return `${h} giờ`;
  return `${h} giờ ${m} phút`;
}

function formatVietnameseDayShort(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dow = dt.getDay();
  const label = dow === 0 ? 'CN' : `Thứ ${dow + 1}`;
  return `${label}, ${pad2(d)}/${pad2(m)}`;
}

function formatVietnameseDayFull(dayKey) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return `${formatVietnameseDayShort(dayKey)}/${y}`;
}

function formatPercentVN(value) {
  const rounded = Math.round(value * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(1).replace('.', ',');
}

function formatHoursVN(hours) {
  const rounded = Math.round(hours * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(1).replace('.', ',');
}

const PERIOD_META = [
  { key: 'morning', label: 'Sáng', range: '04:00 – 13:00', icon: 'sunrise', rank: 0 },
  { key: 'afternoon', label: 'Chiều', range: '13:00 – 18:00', icon: 'sun', rank: 1 },
  { key: 'evening', label: 'Tối', range: '18:00 – 04:00', icon: 'moon', rank: 2 }
];

const PERIOD_RANK = { morning: 0, afternoon: 1, evening: 2 };

function groupSessionsForDay(sessions, dayKey) {
  const byPeriod = { morning: [], afternoon: [], evening: [] };
  let totalSec = 0;
  for (const s of sessions) {
    if (studyDayKey(s.startedAt) !== dayKey) continue;
    const p = getStudyPeriod(s.startedAt);
    byPeriod[p].push(s);
    totalSec += s.durationSec;
  }
  return { byPeriod, totalSec };
}

function aggregatePeriodTasks(periodSessions) {
  const map = new Map();
  for (const s of periodSessions) {
    const name = s.taskName || 'Học tự do';
    map.set(name, (map.get(name) || 0) + s.durationSec);
  }
  return Array.from(map.entries())
    .map(([taskName, durationSec]) => ({ taskName, durationSec }))
    .sort((a, b) => b.durationSec - a.durationSec);
}

/**
 * Cấp 3: tính phần đóng góp của buổi đang xem & lũy kế trước đó trong Tuần / Tháng / Năm
 */
function computePeriodScopeProgress(sessions, plans, dayKey, period) {
  const targetRank = PERIOD_RANK[period];
  const scopes = [
    { id: 'week', label: 'Tuần', key: getWeekKeyFromDayKey(dayKey), getKey: getWeekKeyFromDayKey },
    { id: 'month', label: 'Tháng', key: getMonthKeyFromDayKey(dayKey), getKey: getMonthKeyFromDayKey },
    { id: 'year', label: 'Năm', key: getYearKeyFromDayKey(dayKey), getKey: getYearKeyFromDayKey }
  ];

  return scopes.map((scope) => {
    const plan = plans[scope.key];
    if (!plan || !(plan.targetHours > 0)) {
      return {
        id: scope.id,
        label: scope.label,
        scopeKey: scope.key,
        hasGoal: false
      };
    }

    let prevSec = 0;
    let thisSec = 0;

    for (const s of sessions) {
      const sDay = studyDayKey(s.startedAt);
      if (scope.getKey(sDay) !== scope.key) continue;
      const sPeriod = getStudyPeriod(s.startedAt);
      const sRank = PERIOD_RANK[sPeriod];

      if (sDay < dayKey || (sDay === dayKey && sRank < targetRank)) {
        prevSec += s.durationSec;
      } else if (sDay === dayKey && sRank === targetRank) {
        thisSec += s.durationSec;
      }
    }

    const targetSec = plan.targetHours * 3600;
    const contribPct = (thisSec / targetSec) * 100;
    const prevPct = (prevSec / targetSec) * 100;
    const cumPct = ((prevSec + thisSec) / targetSec) * 100;

    const prevWidth = Math.max(0, Math.min(100, prevPct));
    const contribWidth = Math.max(0, Math.min(100 - prevWidth, contribPct));

    return {
      id: scope.id,
      label: scope.label,
      scopeKey: scope.key,
      hasGoal: true,
      targetHours: plan.targetHours,
      contribPct,
      cumPct,
      prevWidth,
      contribWidth
    };
  });
}

function computeScopeCurrentProgress(sessions, plans, scopeKey, getKeyFn) {
  let totalSec = 0;
  for (const s of sessions) {
    if (getKeyFn(studyDayKey(s.startedAt)) === scopeKey) {
      totalSec += s.durationSec;
    }
  }
  const plan = plans[scopeKey];
  const targetHours = plan && plan.targetHours > 0 ? plan.targetHours : 0;
  const studiedHours = totalSec / 3600;
  const pct = targetHours > 0 ? (studiedHours / targetHours) * 100 : 0;
  return { totalSec, studiedHours, targetHours, pct };
}

function normalizeAndValidateUrl(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return { valid: false };
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { valid: false };
    }
    const host = u.hostname.toLowerCase();
    if (!host || (!host.includes('.') && host !== 'localhost')) {
      return { valid: false };
    }
    return { valid: true, url: u.toString(), hostname: host };
  } catch (_) {
    return { valid: false };
  }
}

function detectDomainBadge(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return null;
  if (h.includes('onenote')) return 'OneNote';
  if (h === 'drive.google.com') return 'Drive';
  if (
    h === 'onedrive.live.com' ||
    h.endsWith('.onedrive.live.com') ||
    h === '1drv.ms' ||
    h === 'sharepoint.com' ||
    h.endsWith('.sharepoint.com')
  ) {
    return 'OneDrive';
  }
  if (
    h === 'youtube.com' ||
    h.endsWith('.youtube.com') ||
    h === 'youtu.be'
  ) {
    return 'YouTube';
  }
  if (h === 'github.com' || h.endsWith('.github.com')) return 'GitHub';
  if (h.includes('lms')) return 'LMS';
  return null;
}

window.SelfStudyPure = {
  studyDayKey,
  getStudyPeriod,
  shiftDayKey,
  weekOfMonth,
  getWeekKeyFromDayKey,
  getWeeksInMonthMeta,
  getMonthKeyFromDayKey,
  getYearKeyFromDayKey,
  getStreakLevel,
  calculateCurrentStreak,
  computePeriodScopeProgress,
  normalizeAndValidateUrl,
  detectDomainBadge
};

/* ============================================================================
 * PHẦN 3: HÀM RENDER TỪNG KHU VỰC & REUSABLE COMPONENTS (Collapsible)
 * ============================================================================ */

const Collapsible = {
  storageKey(id) {
    return `ui.collapse.${id}`;
  },
  isOpen(id, defaultOpen = false) {
    try {
      const val = localStorage.getItem(this.storageKey(id));
      if (val === '1') return true;
      if (val === '0') return false;
    } catch (_) {
      // Ignore storage error
    }
    return Boolean(defaultOpen);
  },
  setOpen(id, open) {
    try {
      localStorage.setItem(this.storageKey(id), open ? '1' : '0');
    } catch (_) {
      // Ignore storage error
    }
  },
  applyDomState(el, open) {
    if (!el) return;
    el.classList.toggle('is-open', open);
    const trigger = el.querySelector(':scope > .collapsible-header > .collapsible-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', String(open));
  },
  render({
    id,
    defaultOpen = false,
    rootClass = '',
    headerClass = '',
    customHeaderHtml = '',
    bodyClass = '',
    innerClass = '',
    triggerHtml = '',
    actionsHtml = '',
    bodyHtml = ''
  }) {
    const open = this.isOpen(id, defaultOpen);
    const headerInner = customHeaderHtml || `
      <button type="button" class="collapsible-trigger" data-collapsible-toggle aria-expanded="${open}">
        <i data-lucide="chevron-down" class="collapsible-chevron w-4 h-4 text-secondary"></i>
        ${triggerHtml}
      </button>
      ${actionsHtml ? `<div class="collapsible-actions" data-collapsible-actions>${actionsHtml}</div>` : ''}
    `;
    return `
      <div class="collapsible ${open ? 'is-open' : ''} ${rootClass}" data-collapsible-id="${escapeHtml(id)}" data-collapsible-default="${defaultOpen ? '1' : '0'}">
        <div class="collapsible-header ${headerClass}">
          ${headerInner}
        </div>
        <div class="collapsible-body ${bodyClass}">
          <div class="collapsible-inner ${innerClass}">
            ${bodyHtml}
          </div>
        </div>
      </div>
    `;
  }
};

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function getActiveTask() {
  if (!store.settings.activeTaskId) return null;
  return store.tasks.find((t) => t.id === store.settings.activeTaskId) || null;
}

function renderHeader() {
  const nowTs = Date.now();
  const dailyMap = buildDailyStudyMap(store.sessions);
  const todayKey = studyDayKey(nowTs);
  const todaySec = dailyMap.get(todayKey) || 0;
  const streak = calculateCurrentStreak(dailyMap, nowTs);

  const todayEl = document.getElementById('header-today-time');
  const streakEl = document.getElementById('header-streak-count');
  if (todayEl) todayEl.textContent = formatDurationText(todaySec);
  if (streakEl) streakEl.textContent = `${streak} ngày`;
}

function computeDisplayRemainingSec(nowTs = Date.now()) {
  const ts = store.timerState;
  if (ts.status === 'running' && ts.endAt) {
    const realRemMs = Math.max(0, ts.endAt - nowTs);
    const simRemMs = realRemMs * ts.speedFactor;
    return Math.ceil(simRemMs / 1000);
  }
  return Math.ceil(ts.remainingSimMs / 1000);
}

function updateTimerDisplayOnly(nowTs = Date.now()) {
  const ts = store.timerState;
  const displayEl = document.getElementById('timer-display');
  const statusEl = document.getElementById('timer-status-label');
  const sec = computeDisplayRemainingSec(nowTs);
  const hms = formatHMS(sec);

  if (displayEl) displayEl.textContent = hms;

  if (ts.status === 'running') {
    const mm = pad2(Math.floor(sec / 60));
    const ss = pad2(sec % 60);
    document.title = `${mm}:${ss} · ${ts.mode === 'study' ? 'Study' : 'Break'}`;
    if (statusEl) {
      statusEl.textContent = ts.mode === 'study'
        ? (store.settings.fastMode ? 'Đang học (Chế độ thử 60x)' : 'Đang tập trung học')
        : (store.settings.fastMode ? 'Đang nghỉ ngắn (Chế độ thử 60x)' : 'Đang nghỉ ngắn');
    }
  } else if (ts.status === 'paused') {
    document.title = 'Tạm dừng · Tự Học';
    if (statusEl) statusEl.textContent = 'Đang tạm dừng · Nhấn Tiếp tục hoặc Reset';
  } else {
    document.title = 'Tự Học · Study Tracker';
    if (statusEl) {
      statusEl.textContent = ts.mode === 'study'
        ? 'Sẵn sàng học · Nhấn Start hoặc Space'
        : 'Chế độ nghỉ ngắn · Break không tính vào streak';
    }
  }
}

function renderTimer() {
  syncBreakCountDay();
  const ts = store.timerState;
  const isLocked = ts.status !== 'idle';
  const timerCard = document.getElementById('timer-card');
  const btnStudy = document.getElementById('btn-mode-study');
  const btnBreak = document.getElementById('btn-mode-break');
  const breakTurnsText = document.getElementById('break-turns-text');
  const breakTurnsDots = document.getElementById('break-turns-dots');
  const chipsWrap = document.getElementById('timer-chips-wrap');
  const customForm = document.getElementById('custom-duration-form');
  const customInput = document.getElementById('input-custom-minutes');
  const startPauseBtn = document.getElementById('btn-timer-start-pause');
  const resetBtn = document.getElementById('btn-timer-reset');
  const activeTaskLabel = document.getElementById('active-task-label');
  const fsBtn = document.getElementById('btn-fullscreen');

  if (timerCard) {
    timerCard.classList.toggle('is-break-mode', ts.mode === 'break');
    timerCard.classList.toggle('is-running-study', ts.mode === 'study' && ts.status === 'running');
  }

  if (btnStudy && btnBreak) {
    btnStudy.classList.toggle('is-active', ts.mode === 'study');
    btnBreak.classList.toggle('is-active', ts.mode === 'break');
    btnStudy.setAttribute('aria-selected', String(ts.mode === 'study'));
    btnBreak.setAttribute('aria-selected', String(ts.mode === 'break'));
    btnStudy.disabled = isLocked;
    btnBreak.disabled = isLocked;
  }

  const usedBreaks = Math.max(0, Math.min(2, store.breakCount.count));
  if (breakTurnsText) {
    breakTurnsText.textContent = `${usedBreaks}/2`;
  }
  if (breakTurnsDots) {
    const dotEls = breakTurnsDots.querySelectorAll('.break-dot');
    dotEls.forEach((dot, idx) => {
      dot.classList.toggle('is-used', idx < usedBreaks);
    });
  }

  // Duration chips
  const presets = ts.mode === 'study' ? [25, 30, 45] : [5, 10, 15];
  const activePreset = ts.mode === 'study' ? ts.studyPreset : ts.breakPreset;
  const customVal = ts.mode === 'study' ? ts.studyCustomMin : ts.breakCustomMin;

  if (chipsWrap) {
    chipsWrap.innerHTML = presets.map((min) => {
      const selected = activePreset === min;
      return `<button type="button" class="duration-chip mono-num ${selected ? 'is-selected' : ''}" data-preset="${min}" ${isLocked ? 'disabled' : ''}>${min}p</button>`;
    }).join('') +
      `<button type="button" class="duration-chip ${activePreset === 'custom' ? 'is-selected' : ''}" data-preset="custom" ${isLocked ? 'disabled' : ''}>Tự chỉnh${activePreset === 'custom' ? ` (${customVal}p)` : ''}</button>`;
  }

  if (customForm && customInput) {
    const showCustom = activePreset === 'custom' && !isLocked;
    customForm.classList.toggle('hidden', !showCustom);
    if (showCustom && document.activeElement !== customInput) {
      customInput.value = String(customVal);
    }
  }

  if (startPauseBtn) {
    if (ts.status === 'running') {
      startPauseBtn.innerHTML = '<i data-lucide="pause" class="w-4 h-4"></i><span>Pause</span>';
    } else if (ts.status === 'paused') {
      startPauseBtn.innerHTML = '<i data-lucide="play" class="w-4 h-4"></i><span>Tiếp tục</span>';
    } else {
      startPauseBtn.innerHTML = '<i data-lucide="play" class="w-4 h-4"></i><span>Start</span>';
    }
  }

  if (resetBtn) {
    resetBtn.disabled = ts.status === 'idle';
    resetBtn.style.opacity = ts.status === 'idle' ? '0.5' : '1';
  }

  if (activeTaskLabel) {
    const activeTask = getActiveTask();
    const displayTaskName = ts.status !== 'idle' && ts.mode === 'study'
      ? ts.sessionTaskName
      : (activeTask ? activeTask.name : 'Học tự do');
    activeTaskLabel.textContent = displayTaskName || 'Học tự do';
  }

  if (fsBtn) {
    const inFs = isTimerFullscreenActive();
    fsBtn.innerHTML = inFs
      ? '<i data-lucide="minimize-2" class="w-4 h-4"></i>'
      : '<i data-lucide="maximize-2" class="w-4 h-4"></i>';
    fsBtn.setAttribute('aria-label', inFs ? 'Thoát toàn màn hình' : 'Phóng toàn màn hình');
  }

  renderQuickTaskDropdown();
  updateTimerDisplayOnly();
  refreshIcons();
}

function renderQuickTaskDropdown() {
  const dropdown = document.getElementById('quick-task-dropdown');
  if (!dropdown) return;
  dropdown.classList.toggle('hidden', !uiState.isQuickTaskOpen);
  if (!uiState.isQuickTaskOpen) return;

  const activeId = store.settings.activeTaskId;
  const items = [
    `<button type="button" class="quick-task-option ${activeId === null ? 'is-active' : ''}" data-quick-task-id="">
      <span class="truncate">Học tự do</span>
      ${activeId === null ? '<i data-lucide="check" class="w-3.5 h-3.5 shrink-0"></i>' : ''}
    </button>`
  ];

  for (const t of store.tasks) {
    const isSel = t.id === activeId;
    items.push(
      `<button type="button" class="quick-task-option ${isSel ? 'is-active' : ''}" data-quick-task-id="${escapeHtml(t.id)}">
        <span class="truncate">${escapeHtml(t.name)}${t.completed ? ' ✓' : ''}</span>
        ${isSel ? '<i data-lucide="check" class="w-3.5 h-3.5 shrink-0"></i>' : ''}
      </button>`
    );
  }
  dropdown.innerHTML = items.join('');
}

function renderStreakCalendar() {
  const titleEl = document.getElementById('streak-month-title');
  const gridEl = document.getElementById('streak-calendar-grid');
  if (!titleEl || !gridEl) return;

  const year = uiState.viewYear;
  const month = uiState.viewMonth; // 0..11
  titleEl.textContent = `Tháng ${pad2(month + 1)}/${year}`;

  const dailyMap = buildDailyStudyMap(store.sessions);
  const todayKey = studyDayKey(Date.now());

  const firstDay = new Date(year, month, 1);
  const startDow = (firstDay.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < startDow; i++) {
    cells.push('<div class="calendar-empty" aria-hidden="true"></div>');
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dKey = `${year}-${pad2(month + 1)}-${pad2(d)}`;
    const sec = dailyMap.get(dKey) || 0;
    const level = getStreakLevel(sec);
    const isToday = dKey === todayKey;
    const ariaText = `${formatVietnameseDayFull(dKey)}, tổng ${formatDurationText(sec)}`;
    cells.push(
      `<button type="button" class="day-cell mono-num streak-${level} ${isToday ? 'is-today' : ''}" data-day-key="${dKey}" data-total-sec="${sec}" aria-label="${escapeHtml(ariaText)}">${d}</button>`
    );
  }

  gridEl.innerHTML = cells.join('');
}

function renderDayDetailModal() {
  const modal = document.getElementById('day-detail-modal');
  const titleEl = document.getElementById('day-detail-title');
  const totalEl = document.getElementById('day-detail-total');
  const periodsEl = document.getElementById('day-detail-periods');
  if (!modal || !titleEl || !totalEl || !periodsEl) return;

  if (!uiState.dayDetailKey) {
    modal.classList.add('hidden');
    return;
  }

  modal.classList.remove('hidden');
  const dayKey = uiState.dayDetailKey;
  const { byPeriod, totalSec } = groupSessionsForDay(store.sessions, dayKey);

  titleEl.textContent = formatVietnameseDayFull(dayKey);
  totalEl.textContent = `Tổng: ${formatDurationText(totalSec)}`;

  periodsEl.innerHTML = PERIOD_META.map((pm) => {
    const pSessions = byPeriod[pm.key];
    const pSec = pSessions.reduce((acc, s) => acc + s.durationSec, 0);
    const isEmpty = pSec <= 0;
    const isOpen = !isEmpty && uiState.openPeriod === pm.key;

    let accordionHtml = '';
    if (isOpen) {
      const taskAgg = aggregatePeriodTasks(pSessions);
      const scopes = computePeriodScopeProgress(store.sessions, store.plans, dayKey, pm.key);

      const tasksHtml = taskAgg.map((item) => `
        <div class="flex items-center justify-between gap-2 text-xs py-1">
          <span class="text-primary truncate">${escapeHtml(item.taskName)}</span>
          <span class="mono-num text-secondary shrink-0">${formatDurationText(item.durationSec)}</span>
        </div>
      `).join('');

      const barsHtml = scopes.map((sc) => {
        if (!sc.hasGoal) {
          return `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="text-secondary">${sc.label} (<span class="mono-num">${escapeHtml(sc.scopeKey)}</span>)</span>
                <span class="text-secondary">Chưa đặt mục tiêu</span>
              </div>
              <div class="progress-track"></div>
            </div>
          `;
        }
        return `
          <div class="space-y-1">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="text-secondary">${sc.label} (<span class="mono-num">${escapeHtml(sc.scopeKey)}</span>)</span>
              <span class="mono-num text-primary">+${formatPercentVN(sc.contribPct)}% · Lũy kế ${formatPercentVN(sc.cumPct)}%</span>
            </div>
            <div class="progress-track" title="Lũy kế trước đó + đóng góp buổi này">
              <div class="progress-seg-prev" style="width: ${sc.prevWidth.toFixed(2)}%"></div>
              <div class="progress-seg-curr" style="width: ${sc.contribWidth.toFixed(2)}%"></div>
            </div>
          </div>
        `;
      }).join('');

      accordionHtml = `
        <div class="period-accordion-body space-y-3">
          <div>
            <div class="text-xs font-semibold text-secondary mb-1.5">Nội dung đã học</div>
            <div class="divide-y divide-white/5">${tasksHtml}</div>
          </div>
          <div class="pt-2 border-t border-white/10 space-y-2.5">
            <div class="text-xs font-semibold text-secondary">Đóng góp tiến độ kỳ</div>
            ${barsHtml}
          </div>
        </div>
      `;
    }

    return `
      <div class="period-item">
        <button type="button" class="period-row-btn" data-period="${pm.key}" ${isEmpty ? 'disabled' : ''} aria-expanded="${isOpen}">
          <div class="flex items-center gap-2.5 min-w-0">
            <i data-lucide="${pm.icon}" class="w-4 h-4 ${isEmpty ? 'text-secondary' : 'accent-icon'} shrink-0"></i>
            <div class="min-w-0">
              <div class="text-sm font-semibold text-primary">${pm.label}</div>
              <div class="mono-num text-xs text-secondary">${pm.range}</div>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="mono-num text-xs sm:text-sm font-medium ${isEmpty ? 'text-secondary' : 'text-primary'}">${formatDurationText(pSec)}</span>
            <i data-lucide="${isOpen ? 'chevron-up' : 'chevron-down'}" class="w-4 h-4 text-secondary"></i>
          </div>
        </button>
        ${accordionHtml}
      </div>
    `;
  }).join('');

  refreshIcons();
}

function renderTasks() {
  const listEl = document.getElementById('task-list');
  const countEl = document.getElementById('tasks-count-label');
  const clearBtn = document.getElementById('btn-clear-completed-tasks');
  if (!listEl || !countEl) return;

  countEl.textContent = `${store.tasks.length} việc`;
  if (clearBtn) {
    const completedCount = store.tasks.filter((t) => t.completed).length;
    clearBtn.disabled = store.tasks.length === 0 || completedCount === 0;
  }

  if (store.tasks.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-secondary py-4 text-center">Chưa có task nào. Thêm đầu việc để theo dõi tiến độ từng môn.</p>`;
    return;
  }

  // Precompute stats per taskId
  const taskStats = new Map();
  for (const s of store.sessions) {
    if (!s.taskId) continue;
    const prev = taskStats.get(s.taskId) || { totalSec: 0, count: 0, latestAt: 0, latestSec: 0 };
    prev.totalSec += s.durationSec;
    prev.count += 1;
    if (s.startedAt >= prev.latestAt) {
      prev.latestAt = s.startedAt;
      prev.latestSec = s.durationSec;
    }
    taskStats.set(s.taskId, prev);
  }

  listEl.innerHTML = store.tasks.map((task) => {
    const isActive = store.settings.activeTaskId === task.id;
    const isExpanded = uiState.expandedTaskId === task.id;
    const stats = taskStats.get(task.id) || { totalSec: 0, count: 0, latestAt: 0, latestSec: 0 };

    let detailsHtml = '';
    if (isExpanded) {
      const latestText = stats.latestAt > 0
        ? `${formatVietnameseDayFull(studyDayKey(stats.latestAt))} · ${formatDurationText(stats.latestSec)}`
        : 'Chưa có phiên nào';
      let estHtml = '';
      if (task.estimatedHours && task.estimatedHours > 0) {
        const studiedHours = stats.totalSec / 3600;
        const pct = Math.min(100, (studiedHours / task.estimatedHours) * 100);
        const truePct = (studiedHours / task.estimatedHours) * 100;
        estHtml = `
          <div class="mt-2.5 space-y-1">
            <div class="flex items-center justify-between text-xs">
              <span class="text-secondary">Tiến độ dự kiến</span>
              <span class="mono-num text-primary">${formatHoursVN(studiedHours)} / ${formatHoursVN(task.estimatedHours)} giờ (${formatPercentVN(truePct)}%)</span>
            </div>
            <div class="progress-track">
              <div class="progress-seg-curr" style="width: ${pct.toFixed(2)}%"></div>
            </div>
          </div>
        `;
      }

      detailsHtml = `
        <div class="mt-2.5 pt-2.5 border-t border-white/10 text-xs space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-secondary">Tổng đã học</span>
            <span class="mono-num text-primary font-medium">${formatDurationText(stats.totalSec)}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-secondary">Số phiên</span>
            <span class="mono-num text-primary">${stats.count} phiên</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-secondary">Phiên gần nhất</span>
            <span class="mono-num text-primary">${escapeHtml(latestText)}</span>
          </div>
          ${estHtml}
        </div>
      `;
    }

    return `
      <div class="task-item ${isActive ? 'is-active-task' : ''}" data-task-id="${escapeHtml(task.id)}">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            <input type="checkbox" class="task-checkbox" data-task-toggle="${escapeHtml(task.id)}" ${task.completed ? 'checked' : ''} aria-label="Đánh dấu hoàn thành ${escapeHtml(task.name)}">
            <button type="button" class="text-left min-w-0 flex-1 cursor-pointer bg-transparent border-0 p-0" data-task-expand="${escapeHtml(task.id)}">
              <div class="text-sm font-medium truncate ${task.completed ? 'line-through text-secondary' : 'text-primary'}">${escapeHtml(task.name)}</div>
              <div class="mono-num text-xs text-secondary mt-0.5">
                ${formatDurationText(stats.totalSec)}${task.estimatedHours ? ` / ${formatHoursVN(task.estimatedHours)}g` : ''}
              </div>
            </button>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" class="task-study-btn ${isActive ? 'is-selected' : ''}" data-task-select="${escapeHtml(task.id)}">
              ${isActive ? 'Đang học' : 'Chọn học'}
            </button>
            <button type="button" class="icon-btn w-7 h-7" data-task-delete="${escapeHtml(task.id)}" aria-label="Xóa task ${escapeHtml(task.name)}">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>
        ${detailsHtml}
      </div>
    `;
  }).join('');

  refreshIcons();
}

function renderDocuments() {
  const formAddGroup = document.getElementById('form-add-doc-group');
  const bulkActions = document.getElementById('doc-bulk-actions');
  const listEl = document.getElementById('doc-groups-list');
  if (!listEl) return;

  if (formAddGroup) {
    formAddGroup.classList.toggle('hidden', !uiState.isAddGroupOpen);
  }
  if (bulkActions) {
    bulkActions.classList.toggle('hidden', store.docGroups.length === 0);
  }

  if (store.docGroups.length === 0) {
    listEl.innerHTML = `<p class="text-xs text-secondary py-4 text-center">Chưa có nhóm tài liệu. Nhấn "Nhóm mới" để thêm link Google Drive, OneNote, LMS...</p>`;
    refreshIcons();
    return;
  }

  listEl.innerHTML = store.docGroups.map((group) => {
    const isRenaming = uiState.renamingGroupId === group.id;
    const isAddingLink = uiState.addingLinkGroupId === group.id;
    const errMsg = uiState.docFormErrorByGroup[group.id] || '';

    const triggerHtml = `
      <i data-lucide="folder" class="w-4 h-4 accent-icon shrink-0"></i>
      <h3 class="text-sm font-semibold text-primary truncate">${escapeHtml(group.name)}</h3>
      <span class="mono-num text-xs text-secondary shrink-0">(${group.links.length})</span>
    `;

    const actionsHtml = `
      <button type="button" class="icon-btn w-7 h-7" data-add-link-toggle="${escapeHtml(group.id)}" title="Thêm link" aria-label="Thêm link vào ${escapeHtml(group.name)}">
        <i data-lucide="plus" class="w-3.5 h-3.5"></i>
      </button>
      <button type="button" class="icon-btn w-7 h-7" data-rename-group-start="${escapeHtml(group.id)}" title="Đổi tên nhóm" aria-label="Đổi tên nhóm ${escapeHtml(group.name)}">
        <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
      </button>
      <button type="button" class="icon-btn w-7 h-7" data-delete-group="${escapeHtml(group.id)}" title="Xóa nhóm" aria-label="Xóa nhóm ${escapeHtml(group.name)}">
        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
      </button>
    `;

    const renameFormHtml = isRenaming
      ? `
        <form class="flex items-center gap-2 flex-1 min-w-0" data-rename-group-form="${escapeHtml(group.id)}">
          <input type="text" class="app-input flex-1 min-w-0 py-1.5 text-xs" name="groupName" value="${escapeHtml(group.name)}" maxlength="80" required>
          <button type="submit" class="btn-accent px-2.5 py-1.5 text-xs font-semibold shrink-0">Lưu</button>
          <button type="button" class="btn-secondary px-2.5 py-1.5 text-xs shrink-0" data-cancel-rename-group>Hủy</button>
        </form>
      `
      : '';

    const addLinkFormHtml = isAddingLink
      ? `
        <form class="mt-2.5 p-2.5 rounded-xl border border-white/10 bg-black/20 space-y-2" data-add-link-form="${escapeHtml(group.id)}">
          <input type="text" name="linkTitle" placeholder="Tên hiển thị (VD: Thư mục bài giảng)" maxlength="120" required class="app-input w-full text-xs">
          <input type="text" name="linkUrl" placeholder="URL (VD: drive.google.com/...)" required class="app-input w-full text-xs">
          ${errMsg ? `<p class="text-xs text-secondary">${escapeHtml(errMsg)}</p>` : ''}
          <div class="flex items-center justify-end gap-2">
            <button type="button" class="btn-secondary px-3 py-1.5 text-xs" data-cancel-add-link>Hủy</button>
            <button type="submit" class="btn-accent px-3 py-1.5 text-xs font-semibold">Thêm link</button>
          </div>
        </form>
      `
      : '';

    const linksHtml = group.links.length === 0
      ? `<p class="text-xs text-secondary mt-2.5">Chưa có liên kết.</p>`
      : `<div class="mt-2.5 space-y-1.5">${group.links.map((link) => {
          let hostname = '';
          try {
            hostname = new URL(link.url).hostname;
          } catch (_) {
            hostname = '';
          }
          const badge = detectDomainBadge(hostname);
          const faviconUrl = hostname
            ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`
            : '';
          const iconHtml = faviconUrl
            ? `<img src="${escapeHtml(faviconUrl)}" alt="" class="doc-favicon" loading="lazy" data-favicon-fallback>`
            : `<i data-lucide="link" class="w-4 h-4 text-secondary shrink-0"></i>`;

          return `
            <div class="doc-link-row">
              <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" class="doc-link-anchor">
                ${iconHtml}
                <span class="doc-link-title text-xs sm:text-sm truncate">${escapeHtml(link.title)}</span>
                ${badge ? `<span class="domain-badge">${escapeHtml(badge)}</span>` : ''}
              </a>
              <button type="button" class="btn-ghost p-1 shrink-0" data-delete-link="${escapeHtml(link.id)}" data-group-id="${escapeHtml(group.id)}" aria-label="Xóa liên kết ${escapeHtml(link.title)}">
                <i data-lucide="x" class="w-3.5 h-3.5"></i>
              </button>
            </div>
          `;
        }).join('')}</div>`;

    return Collapsible.render({
      id: `doc-${group.id}`,
      defaultOpen: true,
      rootClass: 'doc-group-card',
      customHeaderHtml: isRenaming ? renameFormHtml : '',
      triggerHtml,
      actionsHtml: isRenaming ? '' : actionsHtml,
      bodyHtml: `${addLinkFormHtml}${linksHtml}`
    });
  }).join('');

  refreshIcons();
}

function getPlanScopeGetKeyFn(scopeKey) {
  if (/^\d{4}-\d{2}-W\d$/.test(scopeKey)) return getWeekKeyFromDayKey;
  if (/^\d{4}-\d{2}$/.test(scopeKey)) return getMonthKeyFromDayKey;
  return getYearKeyFromDayKey;
}

function updatePlanProgressOnly(scopeKey) {
  const getKeyFn = getPlanScopeGetKeyFn(scopeKey);
  const prog = computeScopeCurrentProgress(store.sessions, store.plans, scopeKey, getKeyFn);
  const markup = renderPlanProgressMarkup(prog);
  document.querySelectorAll(`[data-plan-progress="${CSS.escape(scopeKey)}"]`).forEach((el) => {
    el.innerHTML = markup;
  });
}

function renderPlanProgressMarkup(prog) {
  if (!(prog.targetHours > 0)) {
    return `
      <div class="flex items-center justify-between text-xs text-secondary">
        <span>Chưa đặt mục tiêu</span>
        <span class="mono-num">${formatHoursVN(prog.studiedHours)} giờ đã học</span>
      </div>
      <div class="progress-track mt-1.5"></div>
    `;
  }
  const barWidth = Math.min(100, prog.pct);
  return `
    <div class="flex items-center justify-between gap-2 text-xs">
      <span class="text-secondary">Tiến độ</span>
      <span class="mono-num text-primary">${formatHoursVN(prog.studiedHours)} / ${formatHoursVN(prog.targetHours)} giờ · ${formatPercentVN(prog.pct)}%</span>
    </div>
    <div class="progress-track mt-1.5">
      <div class="progress-seg-curr" style="width: ${barWidth.toFixed(2)}%"></div>
    </div>
  `;
}

function renderPlanRow({ label, scopeKey, getKeyFn, status = 'future' }) {
  const plan = store.plans[scopeKey] || { title: '', targetHours: 0 };
  const prog = computeScopeCurrentProgress(store.sessions, store.plans, scopeKey, getKeyFn);
  const hoursVal = plan.targetHours > 0 ? String(plan.targetHours) : '';
  const statusClass = status === 'current'
    ? 'plan-row-current'
    : status === 'past'
      ? 'plan-row-past'
      : '';

  return `
    <div class="plan-row ${statusClass} space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs sm:text-sm font-semibold text-primary">${escapeHtml(label)}</span>
        <span class="mono-num text-xs text-secondary">${escapeHtml(scopeKey)}</span>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <input
          type="text"
          placeholder="Tên mục tiêu..."
          value="${escapeHtml(plan.title || '')}"
          maxlength="120"
          data-plan-title="${escapeHtml(scopeKey)}"
          class="app-input sm:col-span-8 min-w-0 text-xs sm:text-sm"
        >
        <div class="flex items-center gap-2 sm:col-span-4 min-w-0">
          <input
            type="number"
            min="0"
            max="10000"
            step="0.5"
            inputmode="decimal"
            placeholder="Giờ mục tiêu"
            value="${escapeHtml(hoursVal)}"
            data-plan-hours="${escapeHtml(scopeKey)}"
            class="app-input mono-num flex-1 min-w-0 text-xs sm:text-sm"
          >
          <span class="text-xs text-secondary shrink-0">giờ</span>
        </div>
      </div>
      <div data-plan-progress="${escapeHtml(scopeKey)}">
        ${renderPlanProgressMarkup(prog)}
      </div>
    </div>
  `;
}

function renderBigPlans() {
  const section = document.getElementById('section-plans');
  if (!section) return;

  const todayKey = studyDayKey(Date.now());
  const [curYear, curMonth, curDay] = todayKey.split('-').map(Number);
  const curWeekNum = weekOfMonth(curDay);

  const weeksMeta = getWeeksInMonthMeta(curYear, curMonth);
  const currentWeekMeta = weeksMeta.find((w) => w.weekNum === curWeekNum) || weeksMeta[0];

  const weeksRowsHtml = weeksMeta.map((w) => renderPlanRow({
    label: w.label,
    scopeKey: w.key,
    getKeyFn: getWeekKeyFromDayKey,
    status: w.weekNum === curWeekNum ? 'current' : (w.weekNum < curWeekNum ? 'past' : 'future')
  })).join('');

  const curMonthKey = `${curYear}-${pad2(curMonth)}`;
  const monthsRowsHtml = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const key = `${curYear}-${pad2(m)}`;
    return renderPlanRow({
      label: `Tháng ${m}/${curYear}`,
      scopeKey: key,
      getKeyFn: getMonthKeyFromDayKey,
      status: m === curMonth ? 'current' : (m < curMonth ? 'past' : 'future')
    });
  }).join('');

  const yearSet = new Set([curYear - 1, curYear, curYear + 1]);
  for (const s of store.sessions) {
    yearSet.add(Number(getYearKeyFromDayKey(studyDayKey(s.startedAt))));
  }
  for (const k of Object.keys(store.plans)) {
    if (/^\d{4}$/.test(k)) yearSet.add(Number(k));
  }
  const sortedYears = Array.from(yearSet).filter((y) => Number.isFinite(y)).sort((a, b) => a - b);
  const yearsRowsHtml = sortedYears.map((y) => renderPlanRow({
    label: `Năm ${y}`,
    scopeKey: String(y),
    getKeyFn: getYearKeyFromDayKey,
    status: y === curYear ? 'current' : (y < curYear ? 'past' : 'future')
  })).join('');

  const bodyHtml = `
    <div id="plans-grid" class="space-y-4 mt-4">
      <div class="plan-card space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-primary">Tuần này</h3>
          <span class="text-xs text-secondary">Tháng ${curMonth}/${curYear}</span>
        </div>
        ${renderPlanRow({
          label: currentWeekMeta.label,
          scopeKey: currentWeekMeta.key,
          getKeyFn: getWeekKeyFromDayKey,
          status: 'current'
        })}
        ${Collapsible.render({
          id: 'plans-all-weeks',
          defaultOpen: false,
          headerClass: 'pt-1',
          triggerHtml: '<span class="text-xs font-medium text-secondary">Tất cả các tuần của tháng này</span>',
          bodyHtml: `<div class="space-y-2.5 pt-2.5">${weeksRowsHtml}</div>`
        })}
      </div>

      <div class="plan-card space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-primary">Tháng này</h3>
          <span class="text-xs text-secondary">Năm ${curYear}</span>
        </div>
        ${renderPlanRow({
          label: `Tháng ${curMonth}/${curYear}`,
          scopeKey: curMonthKey,
          getKeyFn: getMonthKeyFromDayKey,
          status: 'current'
        })}
        ${Collapsible.render({
          id: 'plans-all-months',
          defaultOpen: false,
          headerClass: 'pt-1',
          triggerHtml: '<span class="text-xs font-medium text-secondary">Tất cả các tháng</span>',
          bodyHtml: `<div class="space-y-2.5 pt-2.5">${monthsRowsHtml}</div>`
        })}
      </div>

      <div class="plan-card space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-primary">Năm nay</h3>
          <span class="text-xs text-secondary">Mục tiêu dài hạn</span>
        </div>
        ${renderPlanRow({
          label: `Năm ${curYear}`,
          scopeKey: String(curYear),
          getKeyFn: getYearKeyFromDayKey,
          status: 'current'
        })}
        ${Collapsible.render({
          id: 'plans-all-years',
          defaultOpen: false,
          headerClass: 'pt-1',
          triggerHtml: '<span class="text-xs font-medium text-secondary">Tất cả các năm</span>',
          bodyHtml: `<div class="space-y-2.5 pt-2.5">${yearsRowsHtml}</div>`
        })}
      </div>
    </div>
  `;

  section.innerHTML = Collapsible.render({
    id: 'plans-section',
    defaultOpen: false,
    headerClass: 'p-5',
    innerClass: 'px-5 pb-5 pt-1 border-t border-white/10',
    triggerHtml: `
      <i data-lucide="target" class="w-4 h-4 accent-icon shrink-0"></i>
      <h2 class="text-base font-semibold text-primary">Kế hoạch lớn</h2>
      <span class="text-xs text-secondary truncate hidden sm:inline">Tuần · Tháng · Năm</span>
    `,
    bodyHtml
  });

  refreshIcons();
}

function renderFooterState() {
  const fastBtn = document.getElementById('btn-toggle-fast-mode');
  if (fastBtn) {
    fastBtn.setAttribute('aria-checked', String(Boolean(store.settings.fastMode)));
  }
}

function renderAll() {
  renderHeader();
  renderTimer();
  renderStreakCalendar();
  renderTasks();
  renderDocuments();
  renderBigPlans();
  renderDayDetailModal();
  renderFooterState();
}

/* ============================================================================
 * PHẦN 4: EVENT HANDLERS, TIMER ENGINE, AUDIO, WAKE LOCK & FULLSCREEN
 * ============================================================================ */

let audioCtx = null;
let wakeLockSentinel = null;
let timerIntervalId = null;
let toastTimeoutId = null;
let bellTimers = [];
let bellActiveOscs = [];
let bellPointerUnlockHandler = null;
let pendingVisibilityOverlay = null;

function showToast(message) {
  const toastEl = document.getElementById('app-toast');
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  if (toastTimeoutId) clearTimeout(toastTimeoutId);
  toastTimeoutId = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 3200);
}

function ensureAudioContextUnlocked() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  } catch (_) {
    // Ignore unsupported audio
  }
}

function triggerSingleChime() {
  try {
    if (navigator.vibrate) {
      navigator.vibrate([180, 90, 180]);
    }
  } catch (_) {
    // Ignore vibrate error
  }

  try {
    ensureAudioContextUnlocked();
    if (!audioCtx || audioCtx.state !== 'running') return false;
    const now = audioCtx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 -> E5 -> G5 soft chime
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.16);
      gain.gain.setValueAtTime(0.0001, now + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.55);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + i * 0.16);
      osc.stop(now + i * 0.16 + 0.58);
      bellActiveOscs.push(osc);
      osc.onended = () => {
        bellActiveOscs = bellActiveOscs.filter((o) => o !== osc);
      };
    });
    return true;
  } catch (_) {
    return false;
  }
}

function stopBellLoop() {
  for (const tid of bellTimers) {
    clearTimeout(tid);
  }
  bellTimers = [];

  for (const osc of bellActiveOscs) {
    try {
      osc.stop();
      osc.disconnect();
    } catch (_) {
      // Ignore already stopped
    }
  }
  bellActiveOscs = [];

  if (bellPointerUnlockHandler) {
    window.removeEventListener('pointerdown', bellPointerUnlockHandler);
    bellPointerUnlockHandler = null;
  }

  try {
    if (navigator.vibrate) navigator.vibrate(0);
  } catch (_) {
    // Ignore
  }
}

function startBellLoop() {
  stopBellLoop();
  const playAttempt = () => {
    if (!triggerSingleChime() && !bellPointerUnlockHandler) {
      bellPointerUnlockHandler = () => {
        bellPointerUnlockHandler = null;
        triggerSingleChime();
      };
      window.addEventListener('pointerdown', bellPointerUnlockHandler, { once: true });
    }
  };

  // Repeat 3 times, 1.5s apart (0ms, 1500ms, 3000ms)
  playAttempt();
  bellTimers.push(setTimeout(playAttempt, 1500));
  bellTimers.push(setTimeout(playAttempt, 3000));
}

async function acquireWakeLock() {
  try {
    if ('wakeLock' in navigator && navigator.wakeLock && !wakeLockSentinel) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    }
  } catch (_) {
    // Unsupported or rejected by battery saver
  }
}

async function releaseWakeLock() {
  try {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch (_) {
    wakeLockSentinel = null;
  }
}

function isTimerFullscreenActive() {
  const container = document.getElementById('timer-fullscreen-container');
  const nativeFsEl = document.fullscreenElement || document.webkitFullscreenElement;
  return Boolean((container && nativeFsEl === container) || uiState.isFocusMode);
}

async function toggleTimerFullscreen() {
  const container = document.getElementById('timer-fullscreen-container');
  if (!container) return;

  const nativeFsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (nativeFsEl === container) {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch (_) {
      // Ignore
    }
    renderTimer();
    return;
  }

  if (uiState.isFocusMode) {
    uiState.isFocusMode = false;
    container.classList.remove('is-focus-mode');
    renderTimer();
    return;
  }

  // Try native Fullscreen API first; fallback to CSS fixed inset-0 focus mode (e.g. iPhone Safari)
  try {
    if (container.requestFullscreen) {
      await container.requestFullscreen();
      renderTimer();
      return;
    }
    if (container.webkitRequestFullscreen) {
      container.webkitRequestFullscreen();
      renderTimer();
      return;
    }
  } catch (_) {
    // Fallback below
  }

  uiState.isFocusMode = true;
  container.classList.add('is-focus-mode');
  renderTimer();
}

const Overlay = {
  queue: [],
  active: null,
  isOpen() {
    return Boolean(this.active);
  },
  open(config) {
    if (!config) return;
    if (this.active) {
      this.queue.push(config);
      return;
    }
    const el = document.getElementById('app-overlay');
    const iconWrap = document.getElementById('app-overlay-icon-wrap');
    const titleEl = document.getElementById('app-overlay-title');
    const subEl = document.getElementById('app-overlay-subtitle');
    const noteEl = document.getElementById('app-overlay-note');
    const primaryBtn = document.getElementById('app-overlay-primary');
    const secondaryBtn = document.getElementById('app-overlay-secondary');
    if (!el || !iconWrap || !titleEl || !subEl || !noteEl || !primaryBtn || !secondaryBtn) return;

    this.active = config;
    iconWrap.innerHTML = `<i data-lucide="${escapeHtml(config.icon || 'bell')}" class="w-7 h-7 accent-icon"></i>`;
    titleEl.textContent = config.title || '';

    if (config.subtitle) {
      subEl.textContent = config.subtitle;
      subEl.classList.remove('hidden');
    } else {
      subEl.textContent = '';
      subEl.classList.add('hidden');
    }

    if (config.note) {
      noteEl.textContent = config.note;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.textContent = '';
      noteEl.classList.add('hidden');
    }

    primaryBtn.textContent = config.primaryText || 'OK';
    if (config.secondaryText) {
      secondaryBtn.textContent = config.secondaryText;
      secondaryBtn.classList.remove('hidden');
    } else {
      secondaryBtn.textContent = '';
      secondaryBtn.classList.add('hidden');
    }

    el.classList.remove('hidden');
    el.classList.add('flex');
    refreshIcons();
    requestAnimationFrame(() => primaryBtn.focus());
  },
  close(action) {
    if (!this.active) return;
    stopBellLoop();
    const el = document.getElementById('app-overlay');
    if (el) {
      el.classList.add('hidden');
      el.classList.remove('flex');
    }
    const cfg = this.active;
    this.active = null;

    if (action === 'primary' && typeof cfg.onPrimary === 'function') {
      cfg.onPrimary();
    } else if (action === 'secondary' && typeof cfg.onSecondary === 'function') {
      cfg.onSecondary();
    }

    if (this.queue.length > 0) {
      const next = this.queue.shift();
      this.open(next);
    }
  }
};

function isAnyModalOpen() {
  const dayOpen = Boolean(uiState.dayDetailKey);
  const importModal = document.getElementById('import-modal');
  const confirmModal = document.getElementById('confirm-modal');
  const importOpen = importModal && !importModal.classList.contains('hidden');
  const confirmOpen = confirmModal && !confirmModal.classList.contains('hidden');
  return dayOpen || importOpen || confirmOpen || Overlay.isOpen();
}

function setIdleDurationForMode(mode, preset, customMin) {
  const ts = store.timerState;
  if (ts.status !== 'idle') return;
  ts.mode = mode;
  if (mode === 'study') {
    ts.studyPreset = preset;
    if (customMin !== undefined) ts.studyCustomMin = clampMinutes(customMin, ts.studyCustomMin);
    const min = ts.studyPreset === 'custom' ? ts.studyCustomMin : ts.studyPreset;
    ts.totalSimMs = min * 60 * 1000;
  } else {
    ts.breakPreset = preset;
    if (customMin !== undefined) ts.breakCustomMin = clampMinutes(customMin, ts.breakCustomMin);
    const min = ts.breakPreset === 'custom' ? ts.breakCustomMin : ts.breakPreset;
    ts.totalSimMs = min * 60 * 1000;
  }
  ts.remainingSimMs = ts.totalSimMs;
  ts.accumulatedSimMs = 0;
  ts.startedAt = null;
  ts.lastResumedAt = null;
  ts.endAt = null;
  saveStore();
  renderTimer();
}

function resetTimerToIdle(keepMode = true) {
  const ts = store.timerState;
  const mode = keepMode ? ts.mode : 'study';
  const min = mode === 'study'
    ? (ts.studyPreset === 'custom' ? ts.studyCustomMin : ts.studyPreset)
    : (ts.breakPreset === 'custom' ? ts.breakCustomMin : ts.breakPreset);
  const totalMs = min * 60 * 1000;

  ts.mode = mode;
  ts.status = 'idle';
  ts.totalSimMs = totalMs;
  ts.remainingSimMs = totalMs;
  ts.accumulatedSimMs = 0;
  ts.startedAt = null;
  ts.lastResumedAt = null;
  ts.endAt = null;
  ts.speedFactor = store.settings.fastMode ? 60 : 1;
}

function recordStudySession(startedAt, durationSec, taskId, taskName) {
  if (durationSec <= 0) return;
  store.sessions.push({
    id: generateId(),
    startedAt,
    durationSec,
    taskId: taskId || null,
    taskName: (taskName && taskName.trim()) ? taskName.trim() : 'Học tự do',
    updatedAt: Date.now()
  });
}

function onTimerComplete(mode) {
  const ts = store.timerState;
  if (ts.status !== 'running' || !ts.endAt) return;

  const actualMode = mode || ts.mode;
  const totalSimMs = ts.totalSimMs;
  const startedAt = ts.startedAt || Date.now();
  const sessionTaskId = ts.sessionTaskId;
  const sessionTaskName = ts.sessionTaskName;

  // Reset running timer immediately so completion runs strictly once per session
  resetTimerToIdle(true);

  let overlayConfig = null;

  if (actualMode === 'study') {
    const durationSec = Math.round(totalSimMs / 1000);
    const studiedMin = Math.round(durationSec / 60);
    recordStudySession(startedAt, durationSec, sessionTaskId, sessionTaskName);

    const hadBreaks = store.breakCount.count > 0;
    store.breakCount = { dayKey: studyDayKey(Date.now()), count: 0 };

    overlayConfig = {
      icon: 'check-circle-2',
      title: 'Đã hết giờ học!',
      subtitle: `Bạn đã học ${studiedMin} phút`,
      note: hadBreaks ? 'Lượt nghỉ đã làm mới: 0/2' : '',
      primaryText: 'Nghỉ ngơi',
      secondaryText: 'Đóng',
      onPrimary: () => {
        setIdleDurationForMode('break', store.timerState.breakPreset);
      }
    };
  } else {
    overlayConfig = {
      icon: 'book-open',
      title: 'Đã hết giờ nghỉ!',
      subtitle: 'Quay lại bàn học thôi.',
      note: '',
      primaryText: 'Bắt đầu học',
      secondaryText: 'Đóng',
      onPrimary: () => {
        setIdleDurationForMode('study', store.timerState.studyPreset);
        handleStartOrPause();
      }
    };
  }

  saveStore();
  releaseWakeLock();
  renderAll();
  startBellLoop();

  if (document.hidden) {
    pendingVisibilityOverlay = overlayConfig;
  } else {
    Overlay.open(overlayConfig);
  }
}

function handleStartOrPause() {
  if (Overlay.isOpen()) return;
  const ts = store.timerState;
  const nowTs = Date.now();

  if (ts.status === 'idle') {
    syncBreakCountDay(nowTs);
    if (ts.mode === 'break') {
      if (store.breakCount.count >= 2) {
        // 3rd+ Start Break: do NOT start timer, show blocking Overlay
        Overlay.open({
          icon: 'alert-triangle',
          title: 'Bạn đã nghỉ hơn 2 lần rồi! Hãy quay lại bàn học ngay.',
          subtitle: '',
          note: '',
          primaryText: 'Tôi quay lại học',
          onPrimary: () => {
            store.timerState.studyPreset = 25;
            setIdleDurationForMode('study', 25);
          }
        });
        return;
      }
      store.breakCount.count += 1;
    }

    ensureAudioContextUnlocked();
    const activeTask = getActiveTask();
    const speed = store.settings.fastMode ? 60 : 1;

    ts.status = 'running';
    ts.startedAt = nowTs;
    ts.lastResumedAt = nowTs;
    ts.accumulatedSimMs = 0;
    ts.remainingSimMs = ts.totalSimMs;
    ts.speedFactor = speed;
    ts.endAt = nowTs + Math.ceil(ts.remainingSimMs / speed);
    ts.sessionTaskId = activeTask ? activeTask.id : null;
    ts.sessionTaskName = activeTask ? activeTask.name : 'Học tự do';
    uiState.isQuickTaskOpen = false;

    saveStore();
    acquireWakeLock();
    renderTimer();
    return;
  }

  if (ts.status === 'running') {
    const effectiveNow = ts.endAt ? Math.min(nowTs, ts.endAt) : nowTs;
    const simDelta = ts.lastResumedAt ? Math.max(0, effectiveNow - ts.lastResumedAt) * ts.speedFactor : 0;
    ts.accumulatedSimMs += simDelta;
    ts.remainingSimMs = Math.max(0, ts.totalSimMs - ts.accumulatedSimMs);
    ts.status = 'paused';
    ts.lastResumedAt = null;
    ts.endAt = null;

    saveStore();
    releaseWakeLock();
    renderTimer();
    return;
  }

  if (ts.status === 'paused') {
    ensureAudioContextUnlocked();
    const speed = store.settings.fastMode ? 60 : 1;
    ts.status = 'running';
    ts.lastResumedAt = nowTs;
    ts.speedFactor = speed;
    ts.endAt = nowTs + Math.ceil(ts.remainingSimMs / speed);

    saveStore();
    acquireWakeLock();
    renderTimer();
  }
}

function handleTimerReset() {
  const ts = store.timerState;
  if (ts.status === 'idle') return;
  const nowTs = Date.now();

  let totalStudiedSimMs = ts.accumulatedSimMs;
  if (ts.status === 'running' && ts.lastResumedAt) {
    const effectiveNow = ts.endAt ? Math.min(nowTs, ts.endAt) : nowTs;
    totalStudiedSimMs += Math.max(0, effectiveNow - ts.lastResumedAt) * ts.speedFactor;
  }

  const durationSec = Math.floor(totalStudiedSimMs / 1000);
  if (ts.mode === 'study' && durationSec >= 60) {
    recordStudySession(
      ts.startedAt || nowTs,
      durationSec,
      ts.sessionTaskId,
      ts.sessionTaskName
    );
    showToast(`Đã lưu phiên học ${formatDurationText(durationSec)}.`);
  }

  resetTimerToIdle(true);
  saveStore();
  releaseWakeLock();
  renderAll();
}

function handleTimerTick() {
  const nowTs = Date.now();
  const currentDay = studyDayKey(nowTs);
  if (currentDay !== uiState.lastObservedStudyDayKey) {
    uiState.lastObservedStudyDayKey = currentDay;
    syncBreakCountDay(nowTs);
    renderHeader();
    renderStreakCalendar();
    renderTimer();
    renderBigPlans();
  }

  const ts = store.timerState;
  if (ts.status !== 'running' || !ts.endAt) return;

  if (nowTs >= ts.endAt) {
    onTimerComplete(ts.mode);
  } else {
    updateTimerDisplayOnly(nowTs);
  }
}

function checkPersistedRunningTimerOnBoot() {
  const ts = store.timerState;
  if (ts.status === 'running' && ts.endAt) {
    if (Date.now() >= ts.endAt) {
      onTimerComplete(ts.mode);
    } else {
      acquireWakeLock();
    }
  }
}

function openConfirmModal(title, message, onConfirm) {
  const modal = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('confirm-modal-title');
  const msgEl = document.getElementById('confirm-modal-message');
  if (!modal || !titleEl || !msgEl) return;

  titleEl.textContent = title;
  msgEl.textContent = message;
  uiState.pendingConfirmAction = onConfirm;
  modal.classList.remove('hidden');
}

function closeConfirmModal() {
  const modal = document.getElementById('confirm-modal');
  if (modal) modal.classList.add('hidden');
  uiState.pendingConfirmAction = null;
}

function bindEvents() {
  // Timer mode switch
  document.getElementById('btn-mode-study').addEventListener('click', () => {
    if (store.timerState.status !== 'idle') return;
    setIdleDurationForMode('study', store.timerState.studyPreset);
  });

  document.getElementById('btn-mode-break').addEventListener('click', () => {
    if (store.timerState.status !== 'idle') return;
    setIdleDurationForMode('break', store.timerState.breakPreset);
  });

  // Timer duration chips
  document.getElementById('timer-chips-wrap').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn || store.timerState.status !== 'idle') return;
    const raw = btn.getAttribute('data-preset');
    const preset = raw === 'custom' ? 'custom' : Number(raw);
    setIdleDurationForMode(store.timerState.mode, preset);
    if (preset === 'custom') {
      const input = document.getElementById('input-custom-minutes');
      if (input) input.focus();
    }
  });

  // Custom duration form
  document.getElementById('custom-duration-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (store.timerState.status !== 'idle') return;
    const input = document.getElementById('input-custom-minutes');
    const val = Number(input.value);
    if (!Number.isFinite(val) || val < 1 || val > 180) {
      showToast('Vui lòng nhập số phút từ 1 đến 180.');
      return;
    }
    setIdleDurationForMode(store.timerState.mode, 'custom', Math.round(val));
  });

  // Start / Pause / Reset
  document.getElementById('btn-timer-start-pause').addEventListener('click', handleStartOrPause);
  document.getElementById('btn-timer-reset').addEventListener('click', handleTimerReset);

  // Fullscreen
  document.getElementById('btn-fullscreen').addEventListener('click', toggleTimerFullscreen);
  document.addEventListener('fullscreenchange', renderTimer);
  document.addEventListener('webkitfullscreenchange', renderTimer);

  // Shared Overlay buttons (only close via buttons; ignore backdrop clicks)
  document.getElementById('app-overlay-primary').addEventListener('click', () => {
    Overlay.close('primary');
  });
  document.getElementById('app-overlay-secondary').addEventListener('click', () => {
    Overlay.close('secondary');
  });

  // Reusable Collapsible delegated handler (action buttons stopPropagation so they never toggle)
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-collapsible-actions]')) {
      e.stopPropagation();
      return;
    }
    const trigger = e.target.closest('[data-collapsible-toggle]');
    if (!trigger) return;
    const root = trigger.closest('.collapsible[data-collapsible-id]');
    if (!root) return;
    const id = root.getAttribute('data-collapsible-id');
    const defaultOpen = root.getAttribute('data-collapsible-default') === '1';
    const nextOpen = !Collapsible.isOpen(id, defaultOpen);
    Collapsible.setOpen(id, nextOpen);
    Collapsible.applyDomState(root, nextOpen);
  });

  // Tab return visibility handler
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const ts = store.timerState;
    if (ts.status === 'running' && ts.endAt && Date.now() >= ts.endAt) {
      onTimerComplete(ts.mode);
      return;
    }
    if (pendingVisibilityOverlay) {
      const cfg = pendingVisibilityOverlay;
      pendingVisibilityOverlay = null;
      Overlay.open(cfg);
    }
    if (store.timerState.status === 'running') {
      acquireWakeLock();
    }
  });

  // Quick task selector under timer
  document.getElementById('btn-active-task-pill').addEventListener('click', (e) => {
    e.stopPropagation();
    uiState.isQuickTaskOpen = !uiState.isQuickTaskOpen;
    renderQuickTaskDropdown();
    refreshIcons();
  });

  document.getElementById('quick-task-dropdown').addEventListener('click', (e) => {
    const opt = e.target.closest('[data-quick-task-id]');
    if (!opt) return;
    const taskId = opt.getAttribute('data-quick-task-id') || null;
    store.settings.activeTaskId = taskId;
    store.settings.updatedAt = Date.now();
    uiState.isQuickTaskOpen = false;
    saveStore();
    renderTimer();
    renderTasks();
  });

  document.addEventListener('click', (e) => {
    if (!uiState.isQuickTaskOpen) return;
    const pill = document.getElementById('btn-active-task-pill');
    const dropdown = document.getElementById('quick-task-dropdown');
    if (pill && dropdown && !pill.contains(e.target) && !dropdown.contains(e.target)) {
      uiState.isQuickTaskOpen = false;
      renderQuickTaskDropdown();
    }
  });

  // Calendar navigation
  document.getElementById('btn-prev-month').addEventListener('click', () => {
    if (uiState.viewMonth === 0) {
      uiState.viewMonth = 11;
      uiState.viewYear -= 1;
    } else {
      uiState.viewMonth -= 1;
    }
    renderStreakCalendar();
  });

  document.getElementById('btn-next-month').addEventListener('click', () => {
    if (uiState.viewMonth === 11) {
      uiState.viewMonth = 0;
      uiState.viewYear += 1;
    } else {
      uiState.viewMonth += 1;
    }
    renderStreakCalendar();
  });

  document.getElementById('btn-today-month').addEventListener('click', () => {
    syncViewMonthToToday();
    renderStreakCalendar();
  });

  // Calendar Level 1 hover tooltip (mouse/fine pointer only) & Level 2 click
  const calendarGrid = document.getElementById('streak-calendar-grid');
  const tooltipEl = document.getElementById('streak-tooltip');
  const hoverMql = window.matchMedia('(hover: hover) and (pointer: fine)');

  const positionTooltip = (e) => {
    if (!tooltipEl || tooltipEl.classList.contains('hidden')) return;
    const rect = tooltipEl.getBoundingClientRect();
    const pad = 10;
    let x = e.clientX + 12;
    let y = e.clientY - rect.height - 12;
    if (x + rect.width + pad > window.innerWidth) {
      x = window.innerWidth - rect.width - pad;
    }
    if (y < pad) {
      y = e.clientY + 16;
    }
    tooltipEl.style.left = `${Math.max(pad, x)}px`;
    tooltipEl.style.top = `${Math.max(pad, y)}px`;
  };

  calendarGrid.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || !hoverMql.matches) return;
    const cell = e.target.closest('.day-cell[data-day-key]');
    if (!cell || !tooltipEl) return;
    const dKey = cell.getAttribute('data-day-key');
    const sec = Number(cell.getAttribute('data-total-sec')) || 0;
    tooltipEl.textContent = `${formatVietnameseDayShort(dKey)} · Tổng: ${formatDurationText(sec)}`;
    tooltipEl.classList.remove('hidden');
    positionTooltip(e);
  });

  calendarGrid.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !hoverMql.matches) return;
    positionTooltip(e);
  });

  calendarGrid.addEventListener('pointerout', (e) => {
    if (!tooltipEl) return;
    const related = e.relatedTarget;
    if (!related || !calendarGrid.contains(related) || !related.closest('.day-cell')) {
      tooltipEl.classList.add('hidden');
    }
  });

  calendarGrid.addEventListener('click', (e) => {
    const cell = e.target.closest('.day-cell[data-day-key]');
    if (!cell) return;
    if (tooltipEl) tooltipEl.classList.add('hidden');
    uiState.dayDetailKey = cell.getAttribute('data-day-key');
    uiState.openPeriod = null;
    renderDayDetailModal();
  });

  // Level 2 & 3 Day Detail Modal events
  document.getElementById('btn-close-day-detail').addEventListener('click', () => {
    uiState.dayDetailKey = null;
    uiState.openPeriod = null;
    renderDayDetailModal();
  });

  document.getElementById('day-detail-modal').addEventListener('click', (e) => {
    if (e.target.id === 'day-detail-modal') {
      uiState.dayDetailKey = null;
      uiState.openPeriod = null;
      renderDayDetailModal();
    }
  });

  document.getElementById('day-detail-periods').addEventListener('click', (e) => {
    const btn = e.target.closest('.period-row-btn[data-period]');
    if (!btn || btn.disabled) return;
    const period = btn.getAttribute('data-period');
    uiState.openPeriod = uiState.openPeriod === period ? null : period;
    renderDayDetailModal();
  });

  // Tasks events
  document.getElementById('form-add-task').addEventListener('submit', (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('input-task-name');
    const hoursInput = document.getElementById('input-task-hours');
    const name = nameInput.value.trim();
    if (!name) return;

    const rawHours = hoursInput.value.trim();
    const parsedHours = rawHours ? Number(rawHours) : null;
    const estimatedHours = parsedHours && Number.isFinite(parsedHours) && parsedHours > 0
      ? Math.round(parsedHours * 10) / 10
      : null;

    const nowTs = Date.now();
    store.tasks.unshift({
      id: generateId(),
      name: name.slice(0, 120),
      completed: false,
      estimatedHours,
      createdAt: nowTs,
      updatedAt: nowTs
    });

    nameInput.value = '';
    hoursInput.value = '';
    saveStore();
    renderTasks();
    renderTimer();
  });

  document.getElementById('task-list').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-task-toggle]');
    if (!cb) return;
    const taskId = cb.getAttribute('data-task-toggle');
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.completed = cb.checked;
    task.updatedAt = Date.now();
    saveStore();
    renderTasks();
    renderTimer();
  });

  document.getElementById('task-list').addEventListener('click', (e) => {
    const selectBtn = e.target.closest('[data-task-select]');
    if (selectBtn) {
      const taskId = selectBtn.getAttribute('data-task-select');
      store.settings.activeTaskId = store.settings.activeTaskId === taskId ? null : taskId;
      store.settings.updatedAt = Date.now();
      saveStore();
      renderTasks();
      renderTimer();
      return;
    }

    const delBtn = e.target.closest('[data-task-delete]');
    if (delBtn) {
      const taskId = delBtn.getAttribute('data-task-delete');
      const task = store.tasks.find((t) => t.id === taskId);
      if (!task) return;
      openConfirmModal(
        'Xóa công việc?',
        `Bạn có chắc muốn xóa "${task.name}"? Lịch sử các phiên đã học của task này vẫn được giữ nguyên.`,
        () => {
          store.tasks = store.tasks.filter((t) => t.id !== taskId);
          if (store.settings.activeTaskId === taskId) {
            store.settings.activeTaskId = null;
          }
          if (uiState.expandedTaskId === taskId) {
            uiState.expandedTaskId = null;
          }
          saveStore();
          renderTasks();
          renderTimer();
        }
      );
      return;
    }

    const expandBtn = e.target.closest('[data-task-expand]');
    if (expandBtn) {
      const taskId = expandBtn.getAttribute('data-task-expand');
      uiState.expandedTaskId = uiState.expandedTaskId === taskId ? null : taskId;
      renderTasks();
    }
  });

  // Bulk delete completed tasks
  document.getElementById('btn-clear-completed-tasks').addEventListener('click', () => {
    const completedCount = store.tasks.filter((t) => t.completed).length;
    if (completedCount === 0) return;
    if (!window.confirm(`Xóa tất cả ${completedCount} task đã hoàn thành? Lịch sử học vẫn được giữ.`)) {
      return;
    }
    store.tasks = store.tasks.filter((t) => !t.completed);
    store.settings.activeTaskId = null;
    store.settings.updatedAt = Date.now();
    if (uiState.expandedTaskId && !store.tasks.some((t) => t.id === uiState.expandedTaskId)) {
      uiState.expandedTaskId = null;
    }
    saveStore();
    renderTasks();
    renderTimer();
  });

  // Document events
  document.getElementById('btn-collapse-all-docs').addEventListener('click', () => {
    for (const g of store.docGroups) {
      Collapsible.setOpen(`doc-${g.id}`, false);
    }
    document.querySelectorAll('#doc-groups-list .collapsible[data-collapsible-id]').forEach((el) => {
      Collapsible.applyDomState(el, false);
    });
  });

  document.getElementById('btn-expand-all-docs').addEventListener('click', () => {
    for (const g of store.docGroups) {
      Collapsible.setOpen(`doc-${g.id}`, true);
    }
    document.querySelectorAll('#doc-groups-list .collapsible[data-collapsible-id]').forEach((el) => {
      Collapsible.applyDomState(el, true);
    });
  });
  document.getElementById('btn-toggle-add-group').addEventListener('click', () => {
    uiState.isAddGroupOpen = !uiState.isAddGroupOpen;
    renderDocuments();
    if (uiState.isAddGroupOpen) {
      document.getElementById('input-doc-group-name').focus();
    }
  });

  document.getElementById('btn-cancel-add-group').addEventListener('click', () => {
    uiState.isAddGroupOpen = false;
    renderDocuments();
  });

  document.getElementById('form-add-doc-group').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('input-doc-group-name');
    const name = input.value.trim();
    if (!name) return;
    store.docGroups.push({
      id: generateId(),
      name: name.slice(0, 80),
      updatedAt: Date.now(),
      links: []
    });
    input.value = '';
    uiState.isAddGroupOpen = false;
    saveStore();
    renderDocuments();
  });

  const docGroupsList = document.getElementById('doc-groups-list');

  // Capture-phase listener for favicon image errors (error event does not bubble)
  docGroupsList.addEventListener('error', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.hasAttribute('data-favicon-fallback')) {
      const placeholder = document.createElement('i');
      placeholder.setAttribute('data-lucide', 'link');
      placeholder.className = 'w-4 h-4 text-secondary shrink-0';
      img.replaceWith(placeholder);
      refreshIcons();
    }
  }, true);

  docGroupsList.addEventListener('click', (e) => {
    const addLinkBtn = e.target.closest('[data-add-link-toggle]');
    if (addLinkBtn) {
      e.stopPropagation();
      const gid = addLinkBtn.getAttribute('data-add-link-toggle');
      uiState.addingLinkGroupId = uiState.addingLinkGroupId === gid ? null : gid;
      if (uiState.addingLinkGroupId) {
        Collapsible.setOpen(`doc-${gid}`, true);
      }
      delete uiState.docFormErrorByGroup[gid];
      renderDocuments();
      return;
    }

    if (e.target.closest('[data-cancel-add-link]')) {
      uiState.addingLinkGroupId = null;
      renderDocuments();
      return;
    }

    const renameStartBtn = e.target.closest('[data-rename-group-start]');
    if (renameStartBtn) {
      e.stopPropagation();
      uiState.renamingGroupId = renameStartBtn.getAttribute('data-rename-group-start');
      renderDocuments();
      return;
    }

    if (e.target.closest('[data-cancel-rename-group]')) {
      uiState.renamingGroupId = null;
      renderDocuments();
      return;
    }

    const delGroupBtn = e.target.closest('[data-delete-group]');
    if (delGroupBtn) {
      e.stopPropagation();
      const gid = delGroupBtn.getAttribute('data-delete-group');
      const group = store.docGroups.find((g) => g.id === gid);
      if (!group) return;
      openConfirmModal(
        'Xóa nhóm tài liệu?',
        `Bạn có chắc muốn xóa nhóm "${group.name}" và toàn bộ liên kết bên trong?`,
        () => {
          store.docGroups = store.docGroups.filter((g) => g.id !== gid);
          saveStore();
          renderDocuments();
        }
      );
      return;
    }

    const delLinkBtn = e.target.closest('[data-delete-link]');
    if (delLinkBtn) {
      const lid = delLinkBtn.getAttribute('data-delete-link');
      const gid = delLinkBtn.getAttribute('data-group-id');
      const group = store.docGroups.find((g) => g.id === gid);
      if (!group) return;
      group.links = group.links.filter((l) => l.id !== lid);
      group.updatedAt = Date.now();
      saveStore();
      renderDocuments();
    }
  });

  docGroupsList.addEventListener('submit', (e) => {
    const renameForm = e.target.closest('[data-rename-group-form]');
    if (renameForm) {
      e.preventDefault();
      const gid = renameForm.getAttribute('data-rename-group-form');
      const group = store.docGroups.find((g) => g.id === gid);
      const newName = renameForm.elements.groupName.value.trim();
      if (group && newName) {
        group.name = newName.slice(0, 80);
        group.updatedAt = Date.now();
        uiState.renamingGroupId = null;
        saveStore();
        renderDocuments();
      }
      return;
    }

    const addLinkForm = e.target.closest('[data-add-link-form]');
    if (addLinkForm) {
      e.preventDefault();
      const gid = addLinkForm.getAttribute('data-add-link-form');
      const group = store.docGroups.find((g) => g.id === gid);
      if (!group) return;

      const title = addLinkForm.elements.linkTitle.value.trim();
      const rawUrl = addLinkForm.elements.linkUrl.value.trim();
      const parsed = normalizeAndValidateUrl(rawUrl);

      if (!parsed.valid) {
        uiState.docFormErrorByGroup[gid] = 'URL không hợp lệ. Vui lòng nhập địa chỉ web đúng định dạng.';
        renderDocuments();
        return;
      }

      delete uiState.docFormErrorByGroup[gid];
      group.links.push({
        id: generateId(),
        title: (title || parsed.hostname).slice(0, 120),
        url: parsed.url,
        updatedAt: Date.now()
      });
      group.updatedAt = Date.now();
      uiState.addingLinkGroupId = null;
      saveStore();
      renderDocuments();
    }
  });

  // Big Plans delegated inputs (sync duplicate scopeKey rows without stealing focus)
  document.getElementById('section-plans').addEventListener('input', (e) => {
    const titleInput = e.target.closest('[data-plan-title]');
    if (titleInput) {
      const scopeKey = titleInput.getAttribute('data-plan-title');
      const current = store.plans[scopeKey] || { title: '', targetHours: 0, updatedAt: 0 };
      const nextTitle = titleInput.value.slice(0, 120);
      store.plans[scopeKey] = {
        ...current,
        title: nextTitle,
        updatedAt: Date.now()
      };
      document.querySelectorAll(`[data-plan-title="${CSS.escape(scopeKey)}"]`).forEach((el) => {
        if (el !== titleInput) el.value = nextTitle;
      });
      saveStore();
      return;
    }

    const hoursInput = e.target.closest('[data-plan-hours]');
    if (hoursInput) {
      const scopeKey = hoursInput.getAttribute('data-plan-hours');
      const current = store.plans[scopeKey] || { title: '', targetHours: 0, updatedAt: 0 };
      const val = Number(hoursInput.value);
      store.plans[scopeKey] = {
        ...current,
        targetHours: Number.isFinite(val) && val > 0 ? val : 0,
        updatedAt: Date.now()
      };
      document.querySelectorAll(`[data-plan-hours="${CSS.escape(scopeKey)}"]`).forEach((el) => {
        if (el !== hoursInput) el.value = hoursInput.value;
      });
      saveStore();
      updatePlanProgressOnly(scopeKey);
    }
  });

  // Footer: Export / Import / Seed Sample / Fast Mode
  document.getElementById('btn-export-json').addEventListener('click', () => {
    try {
      const todayKey = studyDayKey(Date.now());
      const payload = JSON.stringify(store, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `selfstudy-${todayKey}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Đã xuất file selfstudy-${todayKey}.json`);
    } catch (_) {
      showToast('Không thể xuất dữ liệu.');
    }
  });

  document.getElementById('btn-import-json').addEventListener('click', () => {
    const fileInput = document.getElementById('input-import-file');
    fileInput.value = '';
    fileInput.click();
  });

  document.getElementById('input-import-file').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const check = validateImportPayload(parsed);
        if (!check.valid) {
          showToast(check.reason);
          return;
        }
        uiState.pendingImportData = check.data;
        const summary = document.getElementById('import-modal-summary');
        if (summary) {
          summary.textContent = `Tìm thấy ${check.data.sessions.length} phiên học, ${check.data.tasks.length} task và ${check.data.docGroups.length} nhóm tài liệu.`;
        }
        document.getElementById('import-modal').classList.remove('hidden');
      } catch (_) {
        showToast('File không phải JSON hợp lệ.');
      }
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-cancel-import').addEventListener('click', () => {
    uiState.pendingImportData = null;
    document.getElementById('import-modal').classList.add('hidden');
  });

  document.getElementById('btn-confirm-import').addEventListener('click', () => {
    if (!uiState.pendingImportData) return;
    const modeRadio = document.querySelector('input[name="import-mode"]:checked');
    const mode = modeRadio ? modeRadio.value : 'merge';
    applyImportData(uiState.pendingImportData, mode);
    uiState.pendingImportData = null;
    document.getElementById('import-modal').classList.add('hidden');
    renderAll();
    showToast(mode === 'overwrite' ? 'Đã ghi đè dữ liệu thành công.' : 'Đã gộp dữ liệu thành công.');
  });

  document.getElementById('btn-seed-sample').addEventListener('click', () => {
    const applySeed = () => {
      const sample = buildSampleData();
      store.sessions = sample.sessions;
      store.tasks = sample.tasks;
      store.plans = sample.plans;
      store.docGroups = sample.docGroups;
      store.settings.activeTaskId = sample.activeTaskId;
      store.settings.updatedAt = Date.now();
      uiState.expandedTaskId = null;
      syncViewMonthToToday();
      saveStore();
      renderAll();
      showToast('Đã nạp dữ liệu mẫu (~30 ngày học).');
    };

    if (store.sessions.length > 0 || store.tasks.length > 0 || store.docGroups.length > 0) {
      openConfirmModal(
        'Nạp dữ liệu mẫu?',
        'Thao tác này sẽ thay thế lịch sử, task, kế hoạch và tài liệu hiện tại bằng dữ liệu mẫu ~30 ngày.',
        applySeed
      );
    } else {
      applySeed();
    }
  });

  document.getElementById('btn-toggle-fast-mode').addEventListener('click', () => {
    const nowTs = Date.now();
    const newFast = !store.settings.fastMode;
    store.settings.fastMode = newFast;
    store.settings.updatedAt = nowTs;

    // Rescale running timer cleanly without corrupting elapsed/remaining time
    const ts = store.timerState;
    if (ts.status === 'running' && ts.lastResumedAt) {
      const effectiveNow = ts.endAt ? Math.min(nowTs, ts.endAt) : nowTs;
      const simDelta = Math.max(0, effectiveNow - ts.lastResumedAt) * ts.speedFactor;
      ts.accumulatedSimMs += simDelta;
      ts.remainingSimMs = Math.max(0, ts.totalSimMs - ts.accumulatedSimMs);
      ts.lastResumedAt = nowTs;
      ts.speedFactor = newFast ? 60 : 1;
      ts.endAt = nowTs + Math.ceil(ts.remainingSimMs / ts.speedFactor);
    } else {
      ts.speedFactor = newFast ? 60 : 1;
    }

    saveStore();
    renderFooterState();
    updateTimerDisplayOnly();
    showToast(newFast ? 'Đã bật chế độ thử: 1 giây = 1 phút' : 'Đã tắt chế độ thử (thời gian thực)');
  });

  // Generic confirm modal buttons
  document.getElementById('btn-cancel-confirm').addEventListener('click', closeConfirmModal);
  document.getElementById('btn-accept-confirm').addEventListener('click', () => {
    const fn = uiState.pendingConfirmAction;
    closeConfirmModal();
    if (typeof fn === 'function') fn();
  });
  document.getElementById('confirm-modal').addEventListener('click', (e) => {
    if (e.target.id === 'confirm-modal') closeConfirmModal();
  });

  // Global Keyboard shortcuts: Space = Start/Pause, F = Fullscreen, Escape = Close modal/focus
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (uiState.dayDetailKey) {
        uiState.dayDetailKey = null;
        uiState.openPeriod = null;
        renderDayDetailModal();
        return;
      }
      if (uiState.isFocusMode) {
        uiState.isFocusMode = false;
        document.getElementById('timer-fullscreen-container').classList.remove('is-focus-mode');
        renderTimer();
        return;
      }
    }

    const active = document.activeElement;
    const isTyping = active && (
      active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' ||
      active.isContentEditable
    );
    if (isTyping || e.ctrlKey || e.metaKey || e.altKey || isAnyModalOpen()) {
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      handleStartOrPause();
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      toggleTimerFullscreen();
    }
  });
}

// App Boot
document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  checkPersistedRunningTimerOnBoot();
  renderAll();
  if (timerIntervalId) clearInterval(timerIntervalId);
  timerIntervalId = setInterval(handleTimerTick, 250);
});
