/**
 * 时光馆 - 前端主逻辑
 * 支持：EdgeOne Pages Cloud API（手机/电脑实时同步）+ 本地离线预览降级
 */
(function () {
  "use strict";

  const STORAGE_TOKEN_KEY = "sgg_token_v1";
  const STORAGE_ROLE_KEY = "sgg_role_v1";
  const LOCAL_DB_NAME = "shiguangguan_local_v1";

  const DEFAULT_CONFIG = {
    siteName: "时光馆",
    subtitle: "在微风与阳光里，珍藏全家的温暖瞬间",
    childName: "小宝",
    childBirthday: "",
  };

  const QUICK_TAGS = {
    child: ["萌照日常", "户外撒欢", "童言童语", "生日纪念", "学会新技能", "校园生活"],
    family: ["全家福", "家庭旅行", "团圆节日", "周末时光", "美食聚餐", "日常碎片"],
  };

  const state = {
    mode: "cloud", // "cloud" | "local"
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || "",
    role: localStorage.getItem(STORAGE_ROLE_KEY) || "",
    config: { ...DEFAULT_CONFIG },
    photos: [],
    stats: { total: 0, childCount: 0, familyCount: 0, milestoneCount: 0, totalBytes: 0 },
    activeTab: "child", // "child" | "family" | "all"
    activeYear: "all",
    activeFilter: "all", // "all" | "milestone" | tagName
    searchQuery: "",
    viewMode: "timeline", // "timeline" | "grid"
    selectedFiles: [], // [{ file, previewUrl, takenDate }]
    dateManuallyEdited: false,
    lightboxIndex: -1,
    filteredPhotos: [],
    editingPhotoId: null,
  };

  const $ = (id) => document.getElementById(id);

  // =========================
  // UTILITIES
  // =========================
  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDateCN(dateStr) {
    if (!dateStr) return "";
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    return `${parts[0]}年${parseInt(parts[1], 10)}月${parseInt(parts[2], 10)}日`;
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function calcChildAge(birthdayStr, targetDateStr) {
    if (!birthdayStr || !targetDateStr) return "";
    const b = new Date(birthdayStr + "T00:00:00");
    const t = new Date(targetDateStr + "T00:00:00");
    if (isNaN(b.getTime()) || isNaN(t.getTime())) return "";
    const diffDays = Math.floor((t - b) / 86400000);
    if (diffDays < 0) return `出生前 ${Math.abs(diffDays)} 天`;
    if (diffDays === 0) return "出生第一天 🎉";
    if (diffDays === 30) return "满月啦 🌕";
    if (diffDays === 100) return "百天纪念 🎈";
    if (diffDays < 60) return `出生第 ${diffDays} 天`;

    let years = t.getFullYear() - b.getFullYear();
    let months = t.getMonth() - b.getMonth();
    let days = t.getDate() - b.getDate();
    if (days < 0) {
      months -= 1;
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }
    if (years === 0) return `${months}个月`;
    if (months === 0) return `${years}周岁 🎂`;
    return `${years}岁${months}个月`;
  }

  function calcDaysSinceBirth(birthdayStr) {
    if (!birthdayStr) return null;
    const b = new Date(birthdayStr + "T00:00:00");
    if (isNaN(b.getTime())) return null;
    const now = new Date();
    const diff = Math.floor((now - b) / 86400000);
    return diff >= 0 ? diff + 1 : null;
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  // Lightweight EXIF DateTimeOriginal extractor for JPEG files
  async function extractExifDate(file) {
    try {
      const slice = file.slice(0, 131072);
      const buf = await slice.arrayBuffer();
      const view = new DataView(buf);
      if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) return null;

      let offset = 2;
      while (offset + 4 < view.byteLength) {
        const marker = view.getUint16(offset, false);
        offset += 2;
        if (marker === 0xffe1) {
          // APP1 Exif
          const exifStart = offset + 2;
          if (
            exifStart + 6 < view.byteLength &&
            view.getUint32(exifStart, false) === 0x45786966
          ) {
            const tiffStart = exifStart + 6;
            const little = view.getUint16(tiffStart, false) === 0x4949;
            const firstIfd = view.getUint32(tiffStart + 4, little);
            const dateStr = readExifDateFromIfd(view, tiffStart, tiffStart + firstIfd, little);
            if (dateStr) return dateStr;
          }
          break;
        } else if ((marker & 0xff00) !== 0xff00) {
          break;
        } else {
          const size = view.getUint16(offset, false);
          offset += size;
        }
      }
    } catch {
      // Fallback to lastModified
    }
    if (file.lastModified) {
      const d = new Date(file.lastModified);
      if (!isNaN(d.getTime())) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
          d.getDate()
        ).padStart(2, "0")}`;
      }
    }
    return todayISO();
  }

  function readAscii(view, start, len) {
    let s = "";
    for (let i = 0; i < len && start + i < view.byteLength; i++) {
      const c = view.getUint8(start + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  function readExifDateFromIfd(view, tiffStart, ifdOffset, little) {
    if (ifdOffset + 2 > view.byteLength) return null;
    const entries = view.getUint16(ifdOffset, little);
    let exifIfdPtr = null;
    let fallbackDate = null;

    for (let i = 0; i < entries; i++) {
      const entry = ifdOffset + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      const tag = view.getUint16(entry, little);
      if (tag === 0x8769) {
        exifIfdPtr = tiffStart + view.getUint32(entry + 8, little);
      } else if (tag === 0x0132 || tag === 0x9003 || tag === 0x9004) {
        const valOffset = tiffStart + view.getUint32(entry + 8, little);
        const raw = readAscii(view, valOffset, 19);
        const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})/);
        if (m) {
          const iso = `${m[1]}-${m[2]}-${m[3]}`;
          if (tag === 0x9003) return iso;
          fallbackDate = iso;
        }
      }
    }
    if (exifIfdPtr) {
      const sub = readExifDateFromIfd(view, tiffStart, exifIfdPtr, little);
      if (sub) return sub;
    }
    return fallbackDate;
  }

  // Client-side Canvas compression (full + thumbnail)
  function compressImage(file, maxSide, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) {
              h = Math.round((h * maxSide) / w);
              w = maxSide;
            } else {
              w = Math.round((w * maxSide) / h);
              h = maxSide;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          URL.revokeObjectURL(url);
          resolve({ dataUrl, width: w, height: h });
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("图片读取失败，请换一张试试"));
      };
      img.src = url;
    });
  }

  // =========================
  // LOCAL INDEXEDDB FALLBACK (when opened locally without Cloud Functions)
  // =========================
  const localBackend = {
    dbPromise: null,
    openDB() {
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(LOCAL_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return this.dbPromise;
    },
    async get(key) {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readonly");
        const req = tx.objectStore("kv").get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    async set(key, val) {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async del(key) {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async getConfig() {
      const cfg = (await this.get("config")) || {
        ...DEFAULT_CONFIG,
        viewerPass: "2026",
        adminPass: "8888",
      };
      return cfg;
    },
    async login(passcode) {
      const cfg = await this.getConfig();
      const p = String(passcode || "").trim();
      let role = null;
      if (p === cfg.adminPass) role = "admin";
      else if (p === cfg.viewerPass) role = "viewer";
      if (!role) throw new Error("口令不对哦，再试一次吧");
      return { ok: true, role, token: `local:${role}`, config: cfg };
    },
    async listPhotos() {
      const cfg = await this.getConfig();
      const photos = (await this.get("photos")) || [];
      photos.sort((a, b) => (b.takenDate || "").localeCompare(a.takenDate || ""));
      const totalBytes = photos.reduce((s, p) => s + (p.bytes || 0), 0);
      return {
        ok: true,
        role: state.role,
        config: cfg,
        photos,
        stats: {
          total: photos.length,
          childCount: photos.filter((p) => p.category === "child").length,
          familyCount: photos.filter((p) => p.category === "family").length,
          milestoneCount: photos.filter((p) => p.isMilestone).length,
          totalBytes,
        },
      };
    },
    async addPhoto(payload) {
      const id = `lp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await this.set(`full:${id}`, payload.fullBase64);
      await this.set(`thumb:${id}`, payload.thumbBase64);
      const photo = {
        id,
        category: payload.category,
        title: payload.title,
        story: payload.story,
        takenDate: payload.takenDate,
        location: payload.location,
        tag: payload.tag,
        isMilestone: payload.isMilestone,
        width: payload.width,
        height: payload.height,
        bytes: Math.round((payload.fullBase64.length + payload.thumbBase64.length) * 0.75),
        likes: 0,
        createdAt: new Date().toISOString(),
        localThumb: payload.thumbBase64,
        localFull: payload.fullBase64,
      };
      const photos = (await this.get("photos")) || [];
      photos.unshift(photo);
      await this.set("photos", photos);
      return { ok: true, photo };
    },
    async updatePhoto(id, patch) {
      const photos = (await this.get("photos")) || [];
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) throw new Error("未找到该照片");
      photos[idx] = { ...photos[idx], ...patch };
      await this.set("photos", photos);
      return { ok: true, photo: photos[idx] };
    },
    async deletePhoto(id) {
      const photos = (await this.get("photos")) || [];
      const next = photos.filter((p) => p.id !== id);
      await this.set("photos", next);
      await this.del(`full:${id}`);
      await this.del(`thumb:${id}`);
      return { ok: true };
    },
    async likePhoto(id) {
      const photos = (await this.get("photos")) || [];
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) throw new Error("未找到该照片");
      photos[idx].likes = (photos[idx].likes || 0) + 1;
      await this.set("photos", photos);
      return { ok: true, likes: photos[idx].likes };
    },
    async updateConfig(patch) {
      const cfg = await this.getConfig();
      const next = {
        ...cfg,
        siteName: patch.siteName || cfg.siteName,
        subtitle: patch.subtitle !== undefined ? patch.subtitle : cfg.subtitle,
        childName: patch.childName || cfg.childName,
        childBirthday: patch.childBirthday !== undefined ? patch.childBirthday : cfg.childBirthday,
      };
      if (patch.viewerPasscode) next.viewerPass = patch.viewerPasscode;
      if (patch.adminPasscode) next.adminPass = patch.adminPasscode;
      await this.set("config", next);
      return { ok: true, config: next };
    },
  };

  // =========================
  // UNIFIED API CLIENT
  // =========================
  async function apiFetch(path, options = {}) {
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    const res = await fetch(`/api${path}`, { ...options, headers });
    const text = await res.text();
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(res.ok ? "响应格式异常" : `请求失败 (${res.status})`);
    }
    if (!res.ok) {
      if (res.status === 401 && path !== "/auth/login") {
        clearSession();
        showGate();
      }
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function mediaUrl(photo, kind) {
    if (state.mode === "local") {
      return kind === "full" ? photo.localFull || photo.localThumb : photo.localThumb;
    }
    return `/api/media/${kind}/${encodeURIComponent(photo.id)}?token=${encodeURIComponent(state.token)}`;
  }

  function saveSession(token, role) {
    state.token = token;
    state.role = role;
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.setItem(STORAGE_ROLE_KEY, role);
  }

  function clearSession() {
    state.token = "";
    state.role = "";
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_ROLE_KEY);
  }

  // =========================
  // STARTUP & AUTH
  // =========================
  async function init() {
    startDandelions();
    bindEvents();

    // Detect cloud API vs local preview
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (!res.ok) throw new Error("no cloud");
      const data = await res.json();
      if (data && data.ok && data.mode === "cloud") {
        state.mode = "cloud";
        if (data.config) state.config = { ...DEFAULT_CONFIG, ...data.config };
      } else {
        throw new Error("no cloud");
      }
    } catch {
      state.mode = "local";
      state.config = { ...DEFAULT_CONFIG, ...(await localBackend.getConfig()) };
      $("modeBadge").classList.remove("hidden");
    }

    applyBranding();

    // Try auto-resume session
    if (state.token) {
      try {
        if (state.mode === "cloud") {
          const me = await apiFetch("/auth/me");
          state.role = me.role;
          state.config = { ...DEFAULT_CONFIG, ...me.config };
        } else if (!state.token.startsWith("local:")) {
          throw new Error("stale");
        }
        await enterApp();
        return;
      } catch {
        clearSession();
      }
    }
    showGate();
  }

  function showGate() {
    $("gateScreen").classList.remove("hidden");
    $("appShell").classList.add("hidden");
    $("gateError").textContent = "";
    $("passInput").value = "";
    setTimeout(() => $("passInput").focus(), 120);
  }

  async function enterApp() {
    $("gateScreen").classList.add("hidden");
    $("appShell").classList.remove("hidden");
    updateRoleUI();
    await loadPhotos();
  }

  function applyBranding() {
    const name = state.config.siteName || "时光馆";
    const sub = state.config.subtitle || "在微风与阳光里，珍藏全家的温暖瞬间";
    document.title = `${name} · 家庭与成长记忆`;
    $("gateTitle").textContent = name;
    $("gateSubtitle").textContent = sub;
    $("topBrandName").textContent = name;
    $("heroTitle").textContent = name;
    $("heroSubtitle").textContent = sub;
    $("tabChildLabel").textContent = `${state.config.childName || "宝贝"}成长`;
  }

  function updateRoleUI() {
    const isAdmin = state.role === "admin";
    const pill = $("rolePill");
    pill.textContent = isAdmin ? "馆长模式" : "家人浏览";
    pill.className = `role-pill ${isAdmin ? "admin" : "viewer"}`;

    $("btnTopUpload").classList.toggle("hidden", !isAdmin);
    $("btnSettings").classList.toggle("hidden", !isAdmin);
    $("fabUpload").classList.toggle("hidden", !isAdmin);
  }

  async function handleLogin(e) {
    e.preventDefault();
    const passcode = $("passInput").value.trim();
    if (!passcode) {
      $("gateError").textContent = "请输入家庭口令哦";
      return;
    }
    const btn = $("btnUnlock");
    btn.disabled = true;
    btn.textContent = "正在推开木门...";
    $("gateError").textContent = "";

    try {
      const res =
        state.mode === "cloud"
          ? await apiFetch("/auth/login", {
              method: "POST",
              body: JSON.stringify({ passcode }),
            })
          : await localBackend.login(passcode);

      saveSession(res.token, res.role);
      if (res.config) state.config = { ...DEFAULT_CONFIG, ...res.config };
      applyBranding();
      await enterApp();
      showToast(res.role === "admin" ? "欢迎回到时光馆（馆长模式）" : "欢迎来到时光馆 🌿");
    } catch (err) {
      $("gateError").textContent = err.message || "口令不正确";
    } finally {
      btn.disabled = false;
      btn.textContent = "推门进入时光馆";
    }
  }

  // =========================
  // DATA LOADING & RENDERING
  // =========================
  async function loadPhotos() {
    try {
      const res =
        state.mode === "cloud"
          ? await apiFetch("/photos")
          : await localBackend.listPhotos();
      state.photos = res.photos || [];
      state.stats = res.stats || state.stats;
      if (res.config) state.config = { ...DEFAULT_CONFIG, ...res.config };
      applyBranding();
      renderStats();
      renderFilters();
      renderPhotos();
    } catch (err) {
      showToast(err.message || "加载照片失败");
    }
  }

  function renderStats() {
    $("countChild").textContent = state.stats.childCount || 0;
    $("countFamily").textContent = state.stats.familyCount || 0;
    $("countAll").textContent = state.stats.total || 0;

    const chips = [
      `<span class="stat-chip">📸 共珍藏 <strong>${state.stats.total || 0}</strong> 个瞬间</span>`,
      `<span class="stat-chip">🌟 里程碑 <strong>${state.stats.milestoneCount || 0}</strong> 处</span>`,
    ];
    const days = calcDaysSinceBirth(state.config.childBirthday);
    if (days !== null) {
      chips.unshift(
        `<span class="stat-chip">🌱 陪伴${escapeHtml(state.config.childName || "宝贝")}成长的第 <strong>${days}</strong> 天</span>`
      );
    }
    $("heroStats").innerHTML = chips.join("");
  }

  function getScopedPhotos() {
    return state.photos.filter((p) => {
      if (state.activeTab === "child" && p.category !== "child") return false;
      if (state.activeTab === "family" && p.category !== "family") return false;
      return true;
    });
  }

  function renderFilters() {
    const scoped = getScopedPhotos();
    const years = Array.from(
      new Set(scoped.map((p) => (p.takenDate || "").slice(0, 4)).filter(Boolean))
    ).sort((a, b) => b.localeCompare(a));

    const tags = Array.from(new Set(scoped.map((p) => p.tag).filter(Boolean)));

    const parts = [];
    parts.push(
      `<button class="pill ${state.activeYear === "all" && state.activeFilter === "all" ? "active" : ""}" data-reset="1">全部</button>`
    );
    parts.push(
      `<button class="pill milestone-pill ${state.activeFilter === "milestone" ? "active" : ""}" data-filter="milestone">🌟 里程碑</button>`
    );
    years.forEach((y) => {
      parts.push(
        `<button class="pill ${state.activeYear === y ? "active" : ""}" data-year="${y}">${y}年</button>`
      );
    });
    tags.forEach((t) => {
      parts.push(
        `<button class="pill ${state.activeFilter === t ? "active" : ""}" data-filter="${escapeHtml(t)}"># ${escapeHtml(t)}</button>`
      );
    });

    const bar = $("filterPills");
    bar.innerHTML = parts.join("");
    bar.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.reset) {
          state.activeYear = "all";
          state.activeFilter = "all";
        } else if (btn.dataset.year) {
          state.activeYear = state.activeYear === btn.dataset.year ? "all" : btn.dataset.year;
        } else if (btn.dataset.filter) {
          state.activeFilter = state.activeFilter === btn.dataset.filter ? "all" : btn.dataset.filter;
        }
        renderFilters();
        renderPhotos();
      });
    });
  }

  function renderPhotos() {
    const q = state.searchQuery.trim().toLowerCase();
    const list = getScopedPhotos().filter((p) => {
      if (state.activeYear !== "all" && !(p.takenDate || "").startsWith(state.activeYear)) {
        return false;
      }
      if (state.activeFilter === "milestone" && !p.isMilestone) return false;
      if (state.activeFilter !== "all" && state.activeFilter !== "milestone" && p.tag !== state.activeFilter) {
        return false;
      }
      if (q) {
        const hay = `${p.title || ""} ${p.story || ""} ${p.location || ""} ${p.tag || ""} ${p.takenDate || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    state.filteredPhotos = list;
    const stage = $("galleryStage");

    if (list.length === 0) {
      const isAdmin = state.role === "admin";
      const hasAny = state.photos.length > 0;
      stage.innerHTML = `
        <div class="empty-state">
          <div class="empty-art">${hasAny ? "🍃" : "🏡"}</div>
          <h3>${hasAny ? "这里还没有符合条件的记忆" : "风吹过山坡，第一页正等你写下"}</h3>
          <p>${
            hasAny
              ? "换一个筛选条件看看，或者记录下新的瞬间吧。"
              : "手机和电脑都可以随时上传全家福与宝宝的成长照片，云端永久同步珍藏。"
          }</p>
          ${
            isAdmin
              ? `<button class="btn-primary" id="emptyUploadBtn">📸 上传第一张照片</button>`
              : `<button class="btn-secondary" id="emptySwitchAdminBtn">🔑 切换馆长口令上传照片</button>`
          }
        </div>
      `;
      const upBtn = $("emptyUploadBtn");
      if (upBtn) upBtn.addEventListener("click", openUploadModal);
      const swBtn = $("emptySwitchAdminBtn");
      if (swBtn) swBtn.addEventListener("click", () => { clearSession(); showGate(); });
      return;
    }

    // Group by Year
    const groups = new Map();
    list.forEach((p, idx) => {
      const year = (p.takenDate || "未知年份").slice(0, 4);
      if (!groups.has(year)) groups.set(year, []);
      groups.get(year).push({ photo: p, index: idx });
    });

    const tapes = ["", "tape-sky", "tape-honey", "tape-rose"];
    let html = "";

    groups.forEach((items, year) => {
      const containerClass = state.viewMode === "timeline" ? "photo-timeline" : "photo-grid";
      html += `
        <section class="year-group">
          <div class="year-header">
            <div class="year-badge">🌿 ${escapeHtml(year)}${/^\d{4}$/.test(year) ? "年" : ""}</div>
            <div class="year-line"></div>
            <span class="year-count">${items.length} 个瞬间</span>
          </div>
          <div class="${containerClass}">
            ${items
              .map(({ photo, index }) => {
                const tape = tapes[index % tapes.length];
                const ageText =
                  photo.category === "child"
                    ? calcChildAge(state.config.childBirthday, photo.takenDate)
                    : "";
                const cardHtml = `
                  <article class="photo-card ${tape}">
                    <div class="photo-frame" data-open="${index}">
                      <img src="${mediaUrl(photo, "thumb")}" alt="${escapeHtml(photo.title || "时光记忆")}" loading="lazy" />
                      <div class="card-badges">
                        ${ageText ? `<span class="age-badge">🌱 ${escapeHtml(ageText)}</span>` : `<span></span>`}
                        ${photo.isMilestone ? `<span class="milestone-badge">🌟 里程碑</span>` : ""}
                      </div>
                    </div>
                    <div class="photo-meta">
                      <div class="meta-top">
                        <span>📅 ${escapeHtml(formatDateCN(photo.takenDate))}</span>
                        <span class="meta-cat ${photo.category}">
                          ${photo.category === "child" ? `🌱 ${escapeHtml(state.config.childName || "成长")}` : "🏡 全家时光"}
                        </span>
                      </div>
                      ${photo.title ? `<h3 class="photo-title">${escapeHtml(photo.title)}</h3>` : ""}
                      ${photo.story ? `<p class="photo-story">${escapeHtml(photo.story)}</p>` : ""}
                      <div class="meta-bottom">
                        <div class="meta-tags">
                          ${photo.location ? `<span>📍 ${escapeHtml(photo.location)}</span>` : ""}
                          ${photo.tag ? `<span class="tag-chip"># ${escapeHtml(photo.tag)}</span>` : ""}
                        </div>
                        <button class="like-btn" data-like="${escapeHtml(photo.id)}" title="送一颗小红心">
                          ❤️ <span>${photo.likes || 0}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                `;
                if (state.viewMode === "timeline") {
                  return `<div class="timeline-item ${photo.isMilestone ? "is-milestone" : ""}"><span class="timeline-dot"></span>${cardHtml}</div>`;
                }
                return cardHtml;
              })
              .join("")}
          </div>
        </section>
      `;
    });

    stage.innerHTML = html;

    // Bind open lightbox & like clicks
    stage.querySelectorAll("[data-open]").forEach((el) => {
      el.addEventListener("click", () => openLightbox(Number(el.dataset.open)));
    });
    stage.querySelectorAll("[data-like]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleLike(btn.dataset.like, btn);
      });
    });
  }

  async function handleLike(id, btnEl) {
    try {
      const res =
        state.mode === "cloud"
          ? await apiFetch(`/photos/${encodeURIComponent(id)}/like`, { method: "POST" })
          : await localBackend.likePhoto(id);
      const target = state.photos.find((p) => p.id === id);
      if (target) target.likes = res.likes;
      if (btnEl) {
        const span = btnEl.querySelector("span");
        if (span) span.textContent = res.likes;
      }
      if (state.lightboxIndex >= 0) {
        const cur = state.filteredPhotos[state.lightboxIndex];
        if (cur && cur.id === id) $("lbLikeCount").textContent = res.likes;
      }
      showToast("已送出一颗温暖的小红心 ❤️");
    } catch (err) {
      showToast(err.message || "点赞失败");
    }
  }

  // =========================
  // UPLOAD MODAL (Mobile & PC)
  // =========================
  function openUploadModal() {
    if (state.role !== "admin") {
      showToast("请使用馆长口令登录后上传哦");
      return;
    }
    state.selectedFiles = [];
    state.dateManuallyEdited = false;
    $("upFileInput").value = "";
    $("previewStrip").innerHTML = "";
    $("upTitle").value = "";
    $("upStory").value = "";
    $("upLocation").value = "";
    $("upTag").value = "";
    $("upDate").value = todayISO();
    $("upMilestone").checked = false;
    $("uploadProgress").classList.add("hidden");
    $("btnSubmitUpload").disabled = false;

    const defaultCat = state.activeTab === "family" ? "family" : "child";
    setUploadCategory(defaultCat);
    updateAgePreview();
    $("uploadModal").classList.remove("hidden");
  }

  function closeUploadModal() {
    state.selectedFiles.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    state.selectedFiles = [];
    $("uploadModal").classList.add("hidden");
  }

  function setUploadCategory(cat) {
    $("uploadModal").dataset.category = cat;
    $("segChild").classList.toggle("active", cat === "child");
    $("segFamily").classList.toggle("active", cat === "family");

    const tags = QUICK_TAGS[cat] || [];
    $("quickTags").innerHTML = tags
      .map((t) => `<button type="button" class="quick-tag" data-qtag="${t}">${t}</button>`)
      .join("");
    $("quickTags").querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        $("upTag").value = b.dataset.qtag;
        $("quickTags").querySelectorAll("button").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
      });
    });
    updateAgePreview();
  }

  function updateAgePreview() {
    const cat = $("uploadModal").dataset.category;
    const pill = $("agePreviewPill");
    if (cat === "child" && state.config.childBirthday && $("upDate").value) {
      const age = calcChildAge(state.config.childBirthday, $("upDate").value);
      if (age) {
        pill.textContent = `此时${state.config.childName || "宝贝"} ${age}`;
        pill.classList.remove("hidden");
        return;
      }
    }
    pill.classList.add("hidden");
  }

  async function addSelectedFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      showToast("请选择图片文件哦");
      return;
    }
    const remaining = 9 - state.selectedFiles.length;
    if (remaining <= 0) {
      showToast("单次最多同时选 9 张照片哦");
      return;
    }
    const picked = files.slice(0, remaining);
    for (const file of picked) {
      const exifDate = await extractExifDate(file);
      state.selectedFiles.push({
        file,
        previewUrl: URL.createObjectURL(file),
        takenDate: exifDate || todayISO(),
      });
    }
    // Auto-fill shooting date from first selected photo's EXIF
    if (state.selectedFiles.length > 0 && state.selectedFiles[0].takenDate && !state.dateManuallyEdited) {
      $("upDate").value = state.selectedFiles[0].takenDate;
      updateAgePreview();
    }
    renderPreviewStrip();
  }

  function renderPreviewStrip() {
    const strip = $("previewStrip");
    strip.innerHTML = state.selectedFiles
      .map(
        (item, idx) => `
        <div class="preview-thumb">
          <img src="${item.previewUrl}" alt="预览" />
          <button type="button" class="preview-remove" data-rm="${idx}">×</button>
        </div>
      `
      )
      .join("");
    strip.querySelectorAll("[data-rm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.rm);
        URL.revokeObjectURL(state.selectedFiles[i].previewUrl);
        state.selectedFiles.splice(i, 1);
        renderPreviewStrip();
      });
    });
  }

  async function handleUploadSubmit(e) {
    e.preventDefault();
    if (state.selectedFiles.length === 0) {
      showToast("请先选择要上传的照片哦");
      return;
    }

    const category = $("uploadModal").dataset.category || "child";
    const title = $("upTitle").value.trim();
    const story = $("upStory").value.trim();
    const chosenDate = $("upDate").value || todayISO();
    const location = $("upLocation").value.trim();
    const tag = $("upTag").value.trim();
    const isMilestone = $("upMilestone").checked;

    const btn = $("btnSubmitUpload");
    const prog = $("uploadProgress");
    const progText = $("progressText");
    const progFill = $("progressFill");
    btn.disabled = true;
    prog.classList.remove("hidden");

    let successCount = 0;
    const total = state.selectedFiles.length;

    try {
      for (let i = 0; i < total; i++) {
        const item = state.selectedFiles[i];
        progText.textContent = `正在温柔压缩并封存第 ${i + 1} / ${total} 张照片...`;
        progFill.style.width = `${Math.round(((i + 0.3) / total) * 100)}%`;

        const full = await compressImage(item.file, 1600, 0.85);
        const thumb = await compressImage(item.file, 560, 0.78);

        const payload = {
          category,
          title,
          story,
          takenDate: !state.dateManuallyEdited && item.takenDate ? item.takenDate : chosenDate,
          location,
          tag,
          isMilestone,
          width: full.width,
          height: full.height,
          fullBase64: full.dataUrl,
          thumbBase64: thumb.dataUrl,
        };

        if (state.mode === "cloud") {
          await apiFetch("/photos", {
            method: "POST",
            body: JSON.stringify(payload),
          });
        } else {
          await localBackend.addPhoto(payload);
        }

        successCount += 1;
        progFill.style.width = `${Math.round((successCount / total) * 100)}%`;
      }

      closeUploadModal();
      await loadPhotos();
      showToast(`已成功封存 ${successCount} 张美好记忆 ✨`);
    } catch (err) {
      showToast(`上传中断：${err.message}`);
      btn.disabled = false;
    }
  }

  // =========================
  // LIGHTBOX & EDIT / DELETE
  // =========================
  function openLightbox(index) {
    if (index < 0 || index >= state.filteredPhotos.length) return;
    state.lightboxIndex = index;
    renderLightbox();
    $("lightbox").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    state.lightboxIndex = -1;
    $("lightbox").classList.add("hidden");
    document.body.style.overflow = "";
  }

  function renderLightbox() {
    const p = state.filteredPhotos[state.lightboxIndex];
    if (!p) return;
    $("lbCounter").textContent = `${state.lightboxIndex + 1} / ${state.filteredPhotos.length}`;
    $("lbImg").src = mediaUrl(p, "full");
    $("lbTitle").textContent = p.title || formatDateCN(p.takenDate);

    const metaBits = [`📅 ${formatDateCN(p.takenDate)}`];
    if (p.category === "child") {
      const age = calcChildAge(state.config.childBirthday, p.takenDate);
      if (age) metaBits.push(`🌱 ${state.config.childName || "宝贝"} ${age}`);
    } else {
      metaBits.push("🏡 全家时光");
    }
    if (p.location) metaBits.push(`📍 ${p.location}`);
    if (p.tag) metaBits.push(`# ${p.tag}`);
    if (p.isMilestone) metaBits.push("🌟 重要里程碑");

    $("lbSub").innerHTML = metaBits.map((b) => `<span>${escapeHtml(b)}</span>`).join("");
    $("lbStory").textContent = p.story || "";
    $("lbStory").classList.toggle("hidden", !p.story);
    $("lbLikeCount").textContent = p.likes || 0;

    const isAdmin = state.role === "admin";
    $("lbEditBtn").classList.toggle("hidden", !isAdmin);
    $("lbDeleteBtn").classList.toggle("hidden", !isAdmin);
  }

  function stepLightbox(delta) {
    if (state.filteredPhotos.length <= 1) return;
    state.lightboxIndex =
      (state.lightboxIndex + delta + state.filteredPhotos.length) % state.filteredPhotos.length;
    renderLightbox();
  }

  function openEditModal() {
    const p = state.filteredPhotos[state.lightboxIndex];
    if (!p) return;
    state.editingPhotoId = p.id;
    $("editCategory").value = p.category;
    $("editDate").value = p.takenDate || todayISO();
    $("editTitle").value = p.title || "";
    $("editStory").value = p.story || "";
    $("editLocation").value = p.location || "";
    $("editTag").value = p.tag || "";
    $("editMilestone").checked = Boolean(p.isMilestone);
    $("editModal").classList.remove("hidden");
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    if (!state.editingPhotoId) return;
    const patch = {
      category: $("editCategory").value,
      takenDate: $("editDate").value,
      title: $("editTitle").value.trim(),
      story: $("editStory").value.trim(),
      location: $("editLocation").value.trim(),
      tag: $("editTag").value.trim(),
      isMilestone: $("editMilestone").checked,
    };
    try {
      if (state.mode === "cloud") {
        await apiFetch(`/photos/${encodeURIComponent(state.editingPhotoId)}`, {
          method: "PUT",
          body: JSON.stringify(patch),
        });
      } else {
        await localBackend.updatePhoto(state.editingPhotoId, patch);
      }
      $("editModal").classList.add("hidden");
      await loadPhotos();
      // Refresh lightbox on same photo
      const nextIdx = state.filteredPhotos.findIndex((x) => x.id === state.editingPhotoId);
      if (nextIdx >= 0) {
        state.lightboxIndex = nextIdx;
        renderLightbox();
      } else {
        closeLightbox();
      }
      showToast("记忆已更新 ✨");
    } catch (err) {
      showToast(err.message || "保存失败");
    }
  }

  async function handleDeleteCurrent() {
    const p = state.filteredPhotos[state.lightboxIndex];
    if (!p) return;
    if (!confirm("确定要从时光馆里删除这张照片吗？删除后无法找回哦。")) return;
    try {
      if (state.mode === "cloud") {
        await apiFetch(`/photos/${encodeURIComponent(p.id)}`, { method: "DELETE" });
      } else {
        await localBackend.deletePhoto(p.id);
      }
      closeLightbox();
      await loadPhotos();
      showToast("已删除该照片");
    } catch (err) {
      showToast(err.message || "删除失败");
    }
  }

  // =========================
  // SETTINGS MODAL
  // =========================
  function openSettingsModal() {
    if (state.role !== "admin") return;
    $("cfgSiteName").value = state.config.siteName || "时光馆";
    $("cfgSubtitle").value = state.config.subtitle || "";
    $("cfgChildName").value = state.config.childName || "";
    $("cfgBirthday").value = state.config.childBirthday || "";
    $("cfgViewerPass").value = "";
    $("cfgAdminPass").value = "";

    const used = state.stats.totalBytes || 0;
    const quota = 1024 * 1024 * 1024; // 1 GB
    const pct = Math.min(100, (used / quota) * 100);
    $("storageSummary").textContent = `已珍藏 ${state.stats.total || 0} 张照片 · 已用云端空间 ${formatBytes(used)} / 1 GB (${pct.toFixed(2)}%)`;
    $("storageBarFill").style.width = `${Math.max(pct, used > 0 ? 2 : 0)}%`;
    $("settingsModal").classList.remove("hidden");
  }

  async function handleSettingsSubmit(e) {
    e.preventDefault();
    const payload = {
      siteName: $("cfgSiteName").value.trim() || "时光馆",
      subtitle: $("cfgSubtitle").value.trim(),
      childName: $("cfgChildName").value.trim() || "宝贝",
      childBirthday: $("cfgBirthday").value.trim(),
    };
    const vp = $("cfgViewerPass").value.trim();
    const ap = $("cfgAdminPass").value.trim();
    if (vp) {
      if (vp.length < 3) return showToast("家人查看口令至少需要 3 位哦");
      payload.viewerPasscode = vp;
    }
    if (ap) {
      if (ap.length < 3) return showToast("馆长管理口令至少需要 3 位哦");
      payload.adminPasscode = ap;
    }

    try {
      const res =
        state.mode === "cloud"
          ? await apiFetch("/config", { method: "PUT", body: JSON.stringify(payload) })
          : await localBackend.updateConfig(payload);
      state.config = { ...DEFAULT_CONFIG, ...res.config };
      $("settingsModal").classList.add("hidden");
      applyBranding();
      renderStats();
      renderPhotos();
      showToast("时光馆设置已保存 🌿");
    } catch (err) {
      showToast(err.message || "保存失败");
    }
  }

  // =========================
  // GHIBLI FLOATING DANDELION SEEDS ANIMATION
  // =========================
  function startDandelions() {
    const canvas = $("dandelionCanvas");
    if (!canvas) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    let w = 0;
    let h = 0;
    const seeds = [];
    const COUNT = 22;

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      w = canvas.width = Math.max(300, rect.width);
      h = canvas.height = Math.max(260, rect.height);
    }
    resize();
    window.addEventListener("resize", resize);

    for (let i = 0; i < COUNT; i++) {
      seeds.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 1.4 + Math.random() * 2.4,
        vx: 0.25 + Math.random() * 0.55,
        vy: -0.18 - Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.35 + Math.random() * 0.45,
      });
    }

    function tick() {
      if (!document.hidden) {
        ctx.clearRect(0, 0, w, h);
        for (const s of seeds) {
          s.phase += 0.02;
          s.x += s.vx + Math.sin(s.phase) * 0.28;
          s.y += s.vy + Math.cos(s.phase * 0.7) * 0.14;
          if (s.x > w + 12) s.x = -12;
          if (s.y < -12) s.y = h + 12;

          ctx.save();
          ctx.globalAlpha = s.alpha;
          const grad = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 3);
          grad.addColorStop(0, "rgba(255,255,248,0.95)");
          grad.addColorStop(0.5, "rgba(255,248,225,0.45)");
          grad.addColorStop(1, "rgba(255,248,225,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r * 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // =========================
  // EVENT BINDINGS
  // =========================
  function bindEvents() {
    // Login form
    $("gateForm").addEventListener("submit", handleLogin);
    $("btnEye").addEventListener("click", () => {
      const inp = $("passInput");
      inp.type = inp.type === "password" ? "text" : "password";
    });

    // Top bar
    $("btnTopUpload").addEventListener("click", openUploadModal);
    $("fabUpload").addEventListener("click", openUploadModal);
    $("btnSettings").addEventListener("click", openSettingsModal);
    $("btnLogout").addEventListener("click", () => {
      clearSession();
      showGate();
      showToast("已锁上时光木门");
    });
    $("rolePill").addEventListener("click", () => {
      if (state.role === "viewer") {
        if (confirm("当前为「家人浏览」模式，是否切换输入馆长口令来上传照片？")) {
          clearSession();
          showGate();
        }
      }
    });

    // Main Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeTab = btn.dataset.tab;
        state.activeYear = "all";
        state.activeFilter = "all";
        renderFilters();
        renderPhotos();
      });
    });

    // Search
    $("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderPhotos();
    });

    // View mode toggle
    $("viewTimeline").addEventListener("click", () => {
      state.viewMode = "timeline";
      $("viewTimeline").classList.add("active");
      $("viewGrid").classList.remove("active");
      renderPhotos();
    });
    $("viewGrid").addEventListener("click", () => {
      state.viewMode = "grid";
      $("viewGrid").classList.add("active");
      $("viewTimeline").classList.remove("active");
      renderPhotos();
    });

    // Upload modal
    $("closeUpload").addEventListener("click", closeUploadModal);
    $("cancelUpload").addEventListener("click", closeUploadModal);
    $("segChild").addEventListener("click", () => setUploadCategory("child"));
    $("segFamily").addEventListener("click", () => setUploadCategory("family"));
    $("upDate").addEventListener("change", () => {
      state.dateManuallyEdited = true;
      updateAgePreview();
    });
    $("upFileInput").addEventListener("change", (e) => addSelectedFiles(e.target.files));
    $("uploadForm").addEventListener("submit", handleUploadSubmit);

    // Drag & drop on desktop
    const dz = $("dropzone");
    ["dragenter", "dragover"].forEach((ev) =>
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.add("dragover");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.remove("dragover");
      })
    );
    dz.addEventListener("drop", (e) => addSelectedFiles(e.dataTransfer.files));

    // Settings modal
    $("closeSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
    $("cancelSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
    $("settingsForm").addEventListener("submit", handleSettingsSubmit);

    // Edit modal
    $("closeEdit").addEventListener("click", () => $("editModal").classList.add("hidden"));
    $("cancelEdit").addEventListener("click", () => $("editModal").classList.add("hidden"));
    $("editForm").addEventListener("submit", handleEditSubmit);

    // Lightbox controls + touch swipe + keyboard
    $("lbClose").addEventListener("click", closeLightbox);
    $("lbPrev").addEventListener("click", () => stepLightbox(-1));
    $("lbNext").addEventListener("click", () => stepLightbox(1));
    $("lbLikeBtn").addEventListener("click", () => {
      const p = state.filteredPhotos[state.lightboxIndex];
      if (p) handleLike(p.id, null);
    });
    $("lbEditBtn").addEventListener("click", openEditModal);
    $("lbDeleteBtn").addEventListener("click", handleDeleteCurrent);

    let touchStartX = 0;
    $("lightboxStage").addEventListener("touchstart", (e) => {
      touchStartX = e.changedTouches[0].clientX;
    });
    $("lightboxStage").addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) > 48) stepLightbox(dx < 0 ? 1 : -1);
    });

    document.addEventListener("keydown", (e) => {
      if ($("lightbox").classList.contains("hidden")) return;
      if (e.key === "Escape") closeLightbox();
      if (e.key === "ArrowLeft") stepLightbox(-1);
      if (e.key === "ArrowRight") stepLightbox(1);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
