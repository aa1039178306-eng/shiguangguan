/**
 * 时光馆 - 吉卜力原木书架版前端主逻辑
 * 支持：6本主题精装相册、Web Audio 治愈八音盒/夏日微风、匿名留言墙、EdgeOne Cloud Blob 存储
 */
(function () {
  "use strict";

  const STORAGE_TOKEN_KEY = "sgg_token_v1";
  const STORAGE_ROLE_KEY = "sgg_role_v1";
  const STORAGE_UNAME_KEY = "sgg_uname_v1";
  const LOCAL_DB_NAME = "shiguangguan_local_v1";

  const ALBUM_DEFS = [
    {
      id: "child",
      icon: "🌱",
      defaultTitle: "拾芽集",
      defaultSubtitle: "小宝成长记",
      cover: "./assets/cover-child.jpg",
      themeClass: "book-theme-child",
      tags: ["萌照日常", "户外撒欢", "童言童语", "生日纪念", "学会新技能", "校园生活"],
    },
    {
      id: "family",
      icon: "🏡",
      defaultTitle: "灯火可亲",
      defaultSubtitle: "全家团圆日常",
      cover: "./assets/cover-family.jpg",
      themeClass: "book-theme-family",
      tags: ["全家福", "三代同堂", "团圆过年", "周末宅家", "家庭庆生", "温暖日常"],
    },
    {
      id: "travel",
      icon: "🚂",
      defaultTitle: "山海行囊",
      defaultSubtitle: "旅行与远方",
      cover: "./assets/cover-travel.jpg",
      themeClass: "book-theme-travel",
      tags: ["海边踏浪", "自驾出游", "公园野餐", "山林徒步", "高铁火车", "风景打卡"],
    },
    {
      id: "friends",
      icon: "⛵",
      defaultTitle: "清风故人",
      defaultSubtitle: "挚友相聚时光",
      cover: "./assets/cover-friends.jpg",
      themeClass: "book-theme-friends",
      tags: ["老友重逢", "露营烧烤", "下午茶", "聚会干杯", "闺蜜兄弟", "毕业纪念"],
    },
    {
      id: "food",
      icon: "🍲",
      defaultTitle: "人间小灶",
      defaultSubtitle: "舌尖小确幸",
      cover: "./assets/cover-food.jpg",
      themeClass: "book-theme-food",
      tags: ["家常拿手菜", "宝宝辅食", "火锅烧烤", "甜品烘焙", "探店打卡", "早餐时光"],
    },
    {
      id: "milestones",
      icon: "✨",
      defaultTitle: "星光胶囊",
      defaultSubtitle: "人生高光大事记",
      cover: "./assets/cover-milestones.jpg",
      themeClass: "book-theme-milestones",
      tags: ["满月百天", "周岁抓周", "第一次走路", "入园开学", "乔迁新居", "重要纪念日"],
    },
  ];

  const DEFAULT_CONFIG = {
    siteName: "时光馆",
    subtitle: "在微风与阳光里，珍藏全家的温暖瞬间",
    childName: "小宝",
    childBirthday: "",
    allowPublicView: true,
    albums: {},
  };

  const state = {
    mode: "cloud",
    token: localStorage.getItem(STORAGE_TOKEN_KEY) || "",
    role: localStorage.getItem(STORAGE_ROLE_KEY) || "guest",
    uname: localStorage.getItem(STORAGE_UNAME_KEY) || "",
    config: { ...DEFAULT_CONFIG },
    photos: [],
    messages: [],
    stats: { total: 0, counts: {}, milestoneCount: 0, totalBytes: 0 },
    currentView: "home", // "home" | "album"
    activeAlbum: "child", // "child" | "family" | "travel" | "friends" | "food" | "milestones" | "all"
    activeYear: "all",
    activeFilter: "all",
    searchQuery: "",
    viewMode: "timeline",
    selectedFiles: [],
    dateManuallyEdited: false,
    uploadCategory: "child",
    noteColor: "cream",
    lightboxIndex: -1,
    filteredPhotos: [],
    editingPhotoId: null,
  };

  const $ = (id) => document.getElementById(id);

  function getAlbumMeta(id) {
    if (id === "all") {
      return {
        id: "all",
        icon: "✨",
        title: "全部时光记忆",
        subtitle: "所有相册的珍藏合集",
        cover: "./assets/hero-ghibli.jpg",
        themeClass: "book-theme-family",
        tags: [],
      };
    }
    const def = ALBUM_DEFS.find((a) => a.id === id) || ALBUM_DEFS[0];
    const custom = (state.config.albums && state.config.albums[def.id]) || {};
    return {
      ...def,
      title: custom.title || def.defaultTitle,
      subtitle: custom.subtitle || def.defaultSubtitle,
    };
  }

  // =========================
  // WEB AUDIO: GHIBLI MUSIC BOX & SUMMER BREEZE
  // =========================
  const soundEngine = {
    mode: "off", // "off" | "musicbox" | "breeze"
    ctx: null,
    masterGain: null,
    timerId: null,
    noiseNode: null,
    noteIdx: 0,

    ensureContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.24;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    },

    stop() {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
      if (this.noiseNode) {
        try { this.noiseNode.stop(); } catch {}
        try { this.noiseNode.disconnect(); } catch {}
        this.noiseNode = null;
      }
    },

    playTone(freq, duration = 1.6, vol = 0.14) {
      if (!this.ctx || !this.masterGain || freq <= 0) return;
      const now = this.ctx.currentTime;
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc1.type = "sine";
      osc1.frequency.setValueAtTime(freq, now);
      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(freq * 2, now);

      const g2 = this.ctx.createGain();
      g2.gain.value = 0.12;
      osc2.connect(g2);
      g2.connect(gain);
      osc1.connect(gain);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      gain.connect(this.masterGain);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration + 0.05);
      osc2.stop(now + duration + 0.05);
    },

    startMusicBox() {
      this.stop();
      const ctx = this.ensureContext();
      if (!ctx) return showToast("当前浏览器不支持音频播放");
      // Gentle Ghibli-inspired waltz/music-box pentatonic melody (C5 major/pentatonic)
      const melody = [
        659.25, 783.99, 880.0, 0,
        783.99, 659.25, 587.33, 523.25,
        587.33, 659.25, 783.99, 0,
        659.25, 587.33, 523.25, 0,
        880.0, 1046.5, 987.77, 783.99,
        659.25, 783.99, 587.33, 0,
        523.25, 587.33, 659.25, 783.99,
        587.33, 523.25, 0, 0,
      ];
      this.noteIdx = 0;
      this.playTone(melody[0], 1.7, 0.16);
      this.timerId = setInterval(() => {
        if (document.hidden || this.mode !== "musicbox") return;
        this.noteIdx = (this.noteIdx + 1) % melody.length;
        const f = melody[this.noteIdx];
        if (f > 0) this.playTone(f, 1.8, 0.15);
      }, 520);
    },

    startBreeze() {
      this.stop();
      const ctx = this.ensureContext();
      if (!ctx) return showToast("当前浏览器不支持音频播放");

      // Soft pink-ish filtered wind noise
      const bufferSize = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = data[i];
        data[i] *= 2.8;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 420;

      const gain = ctx.createGain();
      gain.gain.value = 0.25;

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start();
      this.noiseNode = noise;

      // Occasional glass wind chime sparkle
      const chimes = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0];
      this.timerId = setInterval(() => {
        if (document.hidden || this.mode !== "breeze") return;
        if (Math.random() < 0.65) {
          const f = chimes[Math.floor(Math.random() * chimes.length)];
          this.playTone(f, 2.2, 0.08);
        }
      }, 2400);
    },

    cycle() {
      if (this.mode === "off") {
        this.mode = "musicbox";
        this.startMusicBox();
        showToast("🎐 已开启：治愈八音盒");
      } else if (this.mode === "musicbox") {
        this.mode = "breeze";
        this.startBreeze();
        showToast("🍃 已切换：夏日微风与风铃");
      } else {
        this.mode = "off";
        this.stop();
        showToast("🔇 已静音");
      }
      this.updateUI();
    },

    updateUI() {
      const btn = $("btnMusic");
      const icon = $("musicIcon");
      const label = $("musicLabel");
      if (!btn) return;
      btn.classList.toggle("playing", this.mode !== "off");
      if (this.mode === "musicbox") {
        icon.textContent = "🎐";
        label.textContent = "八音盒";
      } else if (this.mode === "breeze") {
        icon.textContent = "🍃";
        label.textContent = "夏日风";
      } else {
        icon.textContent = "🎵";
        label.textContent = "静音";
      }
    },
  };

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

  function formatDateTimeShort(isoStr) {
    if (!isoStr) return "";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return "";
    return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(
      d.getMinutes()
    ).padStart(2, "0")}`;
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
    if (t.getDate() < b.getDate()) months -= 1;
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
    const diff = Math.floor((new Date() - b) / 86400000);
    return diff >= 0 ? diff + 1 : null;
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  }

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
          const exifStart = offset + 2;
          if (exifStart + 6 < view.byteLength && view.getUint32(exifStart, false) === 0x45786966) {
            const tiffStart = exifStart + 6;
            const little = view.getUint16(tiffStart, false) === 0x4949;
            const firstIfd = view.getUint32(tiffStart + 4, little);
            const dateStr = readExifDateFromIfd(view, tiffStart, tiffStart + firstIfd, little);
            if (dateStr) return dateStr;
          }
          break;
        } else if ((marker & 0xff00) !== 0xff00) break;
        else offset += view.getUint16(offset, false);
      }
    } catch {}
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

  function compressImage(file, maxSide, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round((h * maxSide) / w); w = maxSide; }
            else { w = Math.round((w * maxSide) / h); h = maxSide; }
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
  // LOCAL INDEXEDDB FALLBACK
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
        allowPublicView: true,
        uploaders: [],
        viewerPass: "2026",
        adminPass: "8888",
      };
      if (cfg.allowPublicView === undefined) cfg.allowPublicView = true;
      if (!Array.isArray(cfg.uploaders)) cfg.uploaders = [];
      return cfg;
    },
    async login(passcode) {
      const cfg = await this.getConfig();
      const p = String(passcode || "").trim();
      let role = null;
      let uid = "";
      let uname = "";
      if (p === cfg.adminPass) {
        role = "admin";
        uid = "admin";
        uname = "主馆长";
      } else {
        const up = (cfg.uploaders || []).find((u) => u.code === p);
        if (up) {
          role = "uploader";
          uid = up.id;
          uname = up.name;
        } else if (p === cfg.viewerPass) {
          role = "viewer";
          uid = "viewer";
          uname = "家人";
        }
      }
      if (!role) throw new Error("口令或授权码不对哦，再试一次吧");
      return { ok: true, role, uname, token: `local:${role}:${uid}`, config: cfg };
    },
    async verifyToken(token) {
      const cfg = await this.getConfig();
      const parts = String(token || "").split(":");
      if (parts[0] !== "local") throw new Error("stale");
      const role = parts[1];
      const uid = parts[2] || "";
      if (role === "uploader") {
        const found = (cfg.uploaders || []).find((u) => u.id === uid);
        if (!found) throw new Error("revoked");
        return { role, uname: found.name, config: cfg };
      }
      return { role, uname: role === "admin" ? "主馆长" : "家人", config: cfg };
    },
    async listUploaders() {
      const cfg = await this.getConfig();
      return {
        ok: true,
        uploaders: (cfg.uploaders || []).map((u) => ({ id: u.id, name: u.name, createdAt: u.createdAt })),
      };
    },
    async addUploader(name, code) {
      const cfg = await this.getConfig();
      const n = String(name || "").trim().slice(0, 16);
      const c = String(code || "").trim();
      if (!n) throw new Error("请填写授权人称呼");
      if (c.length < 3) throw new Error("专属授权码至少需要 3 位");
      if (c === cfg.adminPass || c === cfg.viewerPass) throw new Error("授权码不能和主馆长或查看口令重复");
      if ((cfg.uploaders || []).some((u) => u.code === c)) throw new Error("该授权码已被使用");
      const u = { id: `lu_${Date.now()}`, name: n, code: c, createdAt: new Date().toISOString() };
      cfg.uploaders = [...(cfg.uploaders || []), u];
      await this.set("config", cfg);
      return { ok: true, uploader: { id: u.id, name: u.name, createdAt: u.createdAt } };
    },
    async deleteUploader(id) {
      const cfg = await this.getConfig();
      cfg.uploaders = (cfg.uploaders || []).filter((u) => u.id !== id);
      await this.set("config", cfg);
      return { ok: true };
    },
    async listPhotos() {
      const cfg = await this.getConfig();
      const photos = (await this.get("photos")) || [];
      photos.sort((a, b) => (b.takenDate || "").localeCompare(a.takenDate || ""));
      const totalBytes = photos.reduce((s, p) => s + (p.bytes || 0), 0);
      const counts = {
        child: photos.filter((p) => p.category === "child").length,
        family: photos.filter((p) => p.category === "family").length,
        travel: photos.filter((p) => p.category === "travel").length,
        friends: photos.filter((p) => p.category === "friends").length,
        food: photos.filter((p) => p.category === "food").length,
        milestones: photos.filter((p) => p.category === "milestones" || p.isMilestone).length,
      };
      return {
        ok: true,
        role: state.role,
        config: cfg,
        photos,
        stats: { total: photos.length, counts, milestoneCount: counts.milestones, totalBytes },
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
        uploadedBy: state.uname || "",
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
      await this.set("photos", photos.filter((p) => p.id !== id));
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
        allowPublicView: typeof patch.allowPublicView === "boolean" ? patch.allowPublicView : cfg.allowPublicView !== false,
        albums: patch.albums !== undefined ? patch.albums : cfg.albums || {},
      };
      if (patch.viewerPasscode) next.viewerPass = patch.viewerPasscode;
      if (patch.adminPasscode) next.adminPass = patch.adminPasscode;
      await this.set("config", next);
      return { ok: true, config: next };
    },
    async listMessages() {
      const msgs = (await this.get("messages")) || [];
      msgs.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      return { ok: true, messages: msgs };
    },
    async addMessage(payload) {
      const content = String(payload.content || "").trim();
      if (!content) throw new Error("请写下一句温暖的留言再贴上去哦");
      const rawAuthor = String(payload.author || "").trim().slice(0, 20);
      const isAnonymous = Boolean(payload.isAnonymous) || !rawAuthor;
      const msg = {
        id: `lm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        content,
        author: isAnonymous ? "" : rawAuthor,
        isAnonymous,
        color: payload.color || "cream",
        likes: 0,
        createdAt: new Date().toISOString(),
      };
      const msgs = (await this.get("messages")) || [];
      msgs.unshift(msg);
      await this.set("messages", msgs);
      return { ok: true, message: msg };
    },
    async likeMessage(id) {
      const msgs = (await this.get("messages")) || [];
      const idx = msgs.findIndex((m) => m.id === id);
      if (idx === -1) throw new Error("未找到该留言");
      msgs[idx].likes = (msgs[idx].likes || 0) + 1;
      await this.set("messages", msgs);
      return { ok: true, likes: msgs[idx].likes };
    },
    async deleteMessage(id) {
      const msgs = (await this.get("messages")) || [];
      await this.set("messages", msgs.filter((m) => m.id !== id));
      return { ok: true };
    },
  };

  // =========================
  // API CLIENT
  // =========================
  async function apiFetch(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(`/api${path}`, { ...options, headers });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch {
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
    const base = `/api/media/${kind}/${encodeURIComponent(photo.id)}`;
    return state.token ? `${base}?token=${encodeURIComponent(state.token)}` : base;
  }

  function saveSession(token, role, uname = "") {
    state.token = token;
    state.role = role;
    state.uname = uname;
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.setItem(STORAGE_ROLE_KEY, role);
    localStorage.setItem(STORAGE_UNAME_KEY, uname);
  }

  function clearSession() {
    state.token = "";
    state.role = state.config.allowPublicView !== false ? "guest" : "";
    state.uname = "";
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_ROLE_KEY);
    localStorage.removeItem(STORAGE_UNAME_KEY);
  }

  function canUpload() {
    return state.role === "admin" || state.role === "uploader";
  }

  function isMainAdmin() {
    return state.role === "admin";
  }

  // =========================
  // STARTUP & AUTH
  // =========================
  async function init() {
    startDandelions();
    bindEvents();

    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (!res.ok) throw new Error("no cloud");
      const data = await res.json();
      if (data && data.ok && data.mode === "cloud") {
        state.mode = "cloud";
        if (data.config) state.config = { ...DEFAULT_CONFIG, ...data.config };
      } else throw new Error("no cloud");
    } catch {
      state.mode = "local";
      state.config = { ...DEFAULT_CONFIG, ...(await localBackend.getConfig()) };
      $("modeBadge").classList.remove("hidden");
    }

    applyBranding();

    if (state.token) {
      try {
        if (state.mode === "cloud") {
          const me = await apiFetch("/auth/me");
          state.role = me.role;
          state.uname = me.uname || "";
          state.config = { ...DEFAULT_CONFIG, ...me.config };
        } else {
          const me = await localBackend.verifyToken(state.token);
          state.role = me.role;
          state.uname = me.uname || "";
          state.config = { ...DEFAULT_CONFIG, ...me.config };
        }
        await enterApp();
        return;
      } catch {
        clearSession();
      }
    }

    // If open viewing is enabled, enter directly as guest without gate!
    if (state.config.allowPublicView !== false) {
      state.role = "guest";
      state.uname = "";
      await enterApp();
      return;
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
    await Promise.all([loadPhotos(), loadMessages()]);
    showHomeView();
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
  }

  function updateRoleUI() {
    const admin = isMainAdmin();
    const uploader = canUpload();
    const loggedIn = Boolean(state.token);
    const pill = $("rolePill");

    if (admin) {
      pill.textContent = "👑 主馆长";
      pill.className = "role-pill admin";
    } else if (state.role === "uploader") {
      pill.textContent = `📸 已授权 · ${state.uname || "家人"}`;
      pill.className = "role-pill uploader";
    } else if (state.role === "viewer") {
      pill.textContent = "家人浏览";
      pill.className = "role-pill viewer";
    } else {
      pill.textContent = "访客浏览";
      pill.className = "role-pill guest";
    }

    $("btnTopUpload").classList.toggle("hidden", !uploader);
    $("btnSettings").classList.toggle("hidden", !admin);
    $("fabUpload").classList.toggle("hidden", !uploader);
    $("btnAlbumUpload").classList.toggle("hidden", !uploader);
    $("btnLoginModal").classList.toggle("hidden", uploader);
    $("btnLogout").classList.toggle("hidden", !loggedIn && state.config.allowPublicView !== false);
    $("btnLogoutText").textContent = admin ? "退出管理" : state.role === "uploader" ? "退出授权" : "锁门";
  }

  async function performLogin(passcode) {
    const res =
      state.mode === "cloud"
        ? await apiFetch("/auth/login", { method: "POST", body: JSON.stringify({ passcode }) })
        : await localBackend.login(passcode);

    saveSession(res.token, res.role, res.uname || "");
    if (res.config) state.config = { ...DEFAULT_CONFIG, ...res.config };
    applyBranding();
    return res;
  }

  async function handleLogin(e) {
    e.preventDefault();
    const passcode = $("passInput").value.trim();
    if (!passcode) {
      $("gateError").textContent = "请输入口令或授权码哦";
      return;
    }
    const btn = $("btnUnlock");
    btn.disabled = true;
    btn.textContent = "正在推开木门...";
    $("gateError").textContent = "";

    try {
      const res = await performLogin(passcode);
      await enterApp();
      showToast(
        res.role === "admin"
          ? "欢迎回来，主馆长 👑"
          : res.role === "uploader"
          ? `欢迎 ${res.uname || ""}，已开启上传权限 📸`
          : "欢迎来到时光馆 🌿"
      );
    } catch (err) {
      $("gateError").textContent = err.message || "口令或授权码不正确";
    } finally {
      btn.disabled = false;
      btn.textContent = "推门进入时光馆";
    }
  }

  function openAuthModal() {
    $("authModalError").textContent = "";
    $("authModalInput").value = "";
    $("authModal").classList.remove("hidden");
    setTimeout(() => $("authModalInput").focus(), 100);
  }

  async function handleAuthModalSubmit(e) {
    e.preventDefault();
    const passcode = $("authModalInput").value.trim();
    if (!passcode) {
      $("authModalError").textContent = "请输入馆长口令或专属授权码";
      return;
    }
    const btn = $("btnAuthModalSubmit");
    btn.disabled = true;
    $("authModalError").textContent = "";
    try {
      const res = await performLogin(passcode);
      $("authModal").classList.add("hidden");
      updateRoleUI();
      renderPhotos();
      renderGuestbook();
      showToast(
        res.role === "admin"
          ? "已进入主馆长模式 👑"
          : res.role === "uploader"
          ? `欢迎 ${res.uname || ""}，已开启上传权限 📸`
          : "已验证身份 🌿"
      );
    } catch (err) {
      $("authModalError").textContent = err.message || "验证失败";
    } finally {
      btn.disabled = false;
    }
  }

  // =========================
  // DATA LOADING & VIEWS
  // =========================
  async function loadPhotos() {
    try {
      const res =
        state.mode === "cloud" ? await apiFetch("/photos") : await localBackend.listPhotos();
      state.photos = res.photos || [];
      state.stats = res.stats || state.stats;
      if (res.config) state.config = { ...DEFAULT_CONFIG, ...res.config };
      applyBranding();
      renderStats();
      renderBookshelf();
      renderRecentStrip();
      if (state.currentView === "album") {
        renderAlbumBanner();
        renderAlbumQuickSwitch();
        renderFilters();
        renderPhotos();
      }
    } catch (err) {
      showToast(err.message || "加载照片失败");
    }
  }

  async function loadMessages() {
    try {
      const res =
        state.mode === "cloud" ? await apiFetch("/messages") : await localBackend.listMessages();
      state.messages = res.messages || [];
      renderStats();
      renderGuestbook();
    } catch (err) {
      showToast(err.message || "加载留言墙失败");
    }
  }

  function renderStats() {
    $("allCountChip").textContent = state.stats.total || 0;
    const chips = [
      `<span class="stat-chip">📚 共珍藏 <strong>${state.stats.total || 0}</strong> 张照片</span>`,
      `<span class="stat-chip">🌟 里程碑 <strong>${state.stats.milestoneCount || 0}</strong> 处</span>`,
      `<span class="stat-chip">📮 留言墙 <strong>${state.messages.length || 0}</strong> 张便签</span>`,
    ];
    const days = calcDaysSinceBirth(state.config.childBirthday);
    if (days !== null) {
      chips.unshift(
        `<span class="stat-chip">🌱 陪伴${escapeHtml(state.config.childName || "小宝")}成长的第 <strong>${days}</strong> 天</span>`
      );
    }
    $("heroStats").innerHTML = chips.join("");
  }

  function showHomeView() {
    state.currentView = "home";
    $("homeView").classList.remove("hidden");
    $("albumView").classList.add("hidden");
    renderBookshelf();
    renderRecentStrip();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openAlbum(albumId) {
    state.currentView = "album";
    state.activeAlbum = albumId || "all";
    state.activeYear = "all";
    state.activeFilter = "all";
    state.searchQuery = "";
    $("searchInput").value = "";
    $("homeView").classList.add("hidden");
    $("albumView").classList.remove("hidden");
    renderAlbumBanner();
    renderAlbumQuickSwitch();
    renderFilters();
    renderPhotos();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // =========================
  // RENDER BOOKSHELF & RECENT
  // =========================
  function renderBookshelf() {
    const counts = state.stats.counts || {};
    const html = ALBUM_DEFS.map((def) => {
      const meta = getAlbumMeta(def.id);
      const count = counts[def.id] || 0;
      return `
        <button type="button" class="book-card ${meta.themeClass}" data-album="${def.id}">
          <div class="book-rivets"><span></span><span></span><span></span></div>
          <div class="book-head">
            <span class="book-sub-pill">${meta.icon} ${escapeHtml(meta.subtitle)}</span>
            <span class="book-count-pill">${count} 张</span>
          </div>
          <h3 class="book-title">《${escapeHtml(meta.title)}》</h3>
          <div class="book-cover-frame">
            <img src="${meta.cover}" alt="${escapeHtml(meta.title)}" />
          </div>
          <div class="book-foot">
            <span>翻开相册</span>
            <span>→</span>
          </div>
        </button>
      `;
    }).join("");

    const grid = $("bookshelfGrid");
    grid.innerHTML = html;
    grid.querySelectorAll("[data-album]").forEach((btn) => {
      btn.addEventListener("click", () => openAlbum(btn.dataset.album));
    });
  }

  function renderRecentStrip() {
    const strip = $("recentStrip");
    const moreBtn = $("btnRecentMore");
    const latest = state.photos.slice(0, 8);
    if (latest.length === 0) {
      moreBtn.classList.add("hidden");
      strip.innerHTML = `<div class="recent-empty">${
        canUpload()
          ? "🍃 书房还空着第一页——点右下角「记下此刻」上传第一张家庭或宝宝成长照吧！"
          : "🍃 书房还空着第一页，等待馆长上传第一张家庭或宝宝成长照~"
      }</div>`;
      return;
    }
    moreBtn.classList.toggle("hidden", state.photos.length <= 4);
    strip.innerHTML = latest
      .map((p, idx) => {
        const meta = getAlbumMeta(p.category);
        return `
          <div class="recent-polaroid" data-recent="${idx}">
            <img src="${mediaUrl(p, "thumb")}" alt="${escapeHtml(p.title || "时光剪影")}" loading="lazy" />
            <div class="recent-cap">${escapeHtml(p.title || meta.title)}</div>
            <div class="recent-sub">
              <span>${meta.icon} ${escapeHtml(meta.title)}</span>
              <span>${escapeHtml((p.takenDate || "").slice(5))}</span>
            </div>
          </div>
        `;
      })
      .join("");

    strip.querySelectorAll("[data-recent]").forEach((el) => {
      el.addEventListener("click", () => {
        state.filteredPhotos = latest;
        openLightbox(Number(el.dataset.recent));
      });
    });
  }

  // =========================
  // RENDER ALBUM DETAIL
  // =========================
  function renderAlbumBanner() {
    const meta = getAlbumMeta(state.activeAlbum);
    const scoped = getScopedPhotos();
    const banner = $("albumBanner");
    banner.className = `album-banner ${meta.themeClass}`;
    banner.innerHTML = `
      <img class="album-banner-img" src="${meta.cover}" alt="${escapeHtml(meta.title)}" />
      <div>
        <span class="book-sub-pill">${meta.icon} ${escapeHtml(meta.subtitle)} · ${scoped.length} 张记忆</span>
        <h2 class="album-banner-title">《${escapeHtml(meta.title)}》</h2>
        <p class="album-banner-desc">${
          meta.id === "milestones"
            ? "自动收录所有重要里程碑瞬间与专门存入这本相册的大日子"
            : meta.id === "child"
            ? `记录${escapeHtml(state.config.childName || "小宝")}的每一次成长与可爱瞬间`
            : "按时间与年份珍藏在这本精装绘本里的温暖画面"
        }</p>
      </div>
    `;
  }

  function renderAlbumQuickSwitch() {
    const pills = [
      ...ALBUM_DEFS.map((a) => {
        const m = getAlbumMeta(a.id);
        return `<button type="button" class="quick-album-pill ${state.activeAlbum === a.id ? "active" : ""}" data-switch="${a.id}">${m.icon} ${escapeHtml(m.title)}</button>`;
      }),
      `<button type="button" class="quick-album-pill ${state.activeAlbum === "all" ? "active" : ""}" data-switch="all">✨ 全部记忆</button>`,
    ];
    const bar = $("albumQuickSwitch");
    bar.innerHTML = pills.join("");
    bar.querySelectorAll("[data-switch]").forEach((b) => {
      b.addEventListener("click", () => openAlbum(b.dataset.switch));
    });
  }

  function getScopedPhotos() {
    if (state.activeAlbum === "all") return state.photos;
    if (state.activeAlbum === "milestones") {
      return state.photos.filter((p) => p.category === "milestones" || p.isMilestone);
    }
    return state.photos.filter((p) => p.category === state.activeAlbum);
  }

  function renderFilters() {
    const scoped = getScopedPhotos();
    const years = Array.from(new Set(scoped.map((p) => (p.takenDate || "").slice(0, 4)).filter(Boolean))).sort((a, b) =>
      b.localeCompare(a)
    );
    const tags = Array.from(new Set(scoped.map((p) => p.tag).filter(Boolean)));
    const parts = [];
    parts.push(
      `<button class="pill ${state.activeYear === "all" && state.activeFilter === "all" ? "active" : ""}" data-reset="1">全部</button>`
    );
    parts.push(
      `<button class="pill milestone-pill ${state.activeFilter === "milestone" ? "active" : ""}" data-filter="milestone">🌟 里程碑</button>`
    );
    years.forEach((y) => {
      parts.push(`<button class="pill ${state.activeYear === y ? "active" : ""}" data-year="${y}">${y}年</button>`);
    });
    tags.forEach((t) => {
      parts.push(`<button class="pill ${state.activeFilter === t ? "active" : ""}" data-filter="${escapeHtml(t)}"># ${escapeHtml(t)}</button>`);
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
      if (state.activeYear !== "all" && !(p.takenDate || "").startsWith(state.activeYear)) return false;
      if (state.activeFilter === "milestone" && !p.isMilestone) return false;
      if (state.activeFilter !== "all" && state.activeFilter !== "milestone" && p.tag !== state.activeFilter) return false;
      if (q) {
        const hay = `${p.title || ""} ${p.story || ""} ${p.location || ""} ${p.tag || ""} ${p.takenDate || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    state.filteredPhotos = list;
    const stage = $("galleryStage");

    if (list.length === 0) {
      const uploader = canUpload();
      stage.innerHTML = `
        <div class="empty-state">
          <div class="empty-art">🍃</div>
          <h3>这本相册里还没有照片哦</h3>
          <p>风吹过山坡，第一页正等你写下温暖的瞬间。</p>
          ${uploader ? `<button class="btn-primary" id="emptyUploadBtn">📸 传第一张照片到这本相册</button>` : ""}
        </div>
      `;
      const upBtn = $("emptyUploadBtn");
      if (upBtn) upBtn.addEventListener("click", () => openUploadModal(state.activeAlbum));
      return;
    }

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
                const meta = getAlbumMeta(photo.category);
                const ageText =
                  photo.category === "child" ? calcChildAge(state.config.childBirthday, photo.takenDate) : "";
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
                        <span class="meta-cat">${meta.icon} ${escapeHtml(meta.title)}</span>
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
  // GUESTBOOK / 匿名留言墙
  // =========================
  function renderGuestbook() {
    $("guestbookCountPill").textContent = `${state.messages.length} 张便签`;
    const grid = $("guestbookGrid");
    if (state.messages.length === 0) {
      grid.innerHTML = `<div class="notes-empty">📌 软木板上还空着第一张小纸条，写下第一句温暖的留言或匿名悄悄话吧~</div>`;
      return;
    }

    const isAdmin = state.role === "admin";
    grid.innerHTML = state.messages
      .map((m) => {
        const colorCls = ["cream", "sage", "pink", "sky"].includes(m.color) ? `note-${m.color}` : "note-cream";
        const isAnon = Boolean(m.isAnonymous) || !m.author;
        const authorLabel = isAnon ? "🕵️ 匿名访客" : `✍️ ${escapeHtml(m.author)}`;
        return `
          <div class="sticky-note ${colorCls}">
            <p class="note-text">${escapeHtml(m.content)}</p>
            <div class="note-foot">
              <span class="note-author ${isAnon ? "anon" : ""}">${authorLabel}</span>
              <div class="note-actions">
                <span>${escapeHtml(formatDateTimeShort(m.createdAt))}</span>
                <button type="button" class="note-btn" data-mlike="${escapeHtml(m.id)}">❤️ ${m.likes || 0}</button>
                ${
                  isAdmin
                    ? `<button type="button" class="note-btn del" data-mdel="${escapeHtml(m.id)}" title="删除留言">🗑️</button>`
                    : ""
                }
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    grid.querySelectorAll("[data-mlike]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.mlike;
        try {
          const res =
            state.mode === "cloud"
              ? await apiFetch(`/messages/${encodeURIComponent(id)}/like`, { method: "POST" })
              : await localBackend.likeMessage(id);
          const item = state.messages.find((x) => x.id === id);
          if (item) item.likes = res.likes;
          btn.textContent = `❤️ ${res.likes}`;
        } catch (err) {
          showToast(err.message || "点赞失败");
        }
      });
    });

    grid.querySelectorAll("[data-mdel]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.mdel;
        if (!confirm("确定要撕下并删除这条留言吗？")) return;
        try {
          if (state.mode === "cloud") {
            await apiFetch(`/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
          } else {
            await localBackend.deleteMessage(id);
          }
          await loadMessages();
          showToast("已移除该留言便签");
        } catch (err) {
          showToast(err.message || "删除失败");
        }
      });
    });
  }

  function updateGuestbookIdentityPreview() {
    const anon = $("gbAnonymous").checked;
    const authorInput = $("gbAuthor");
    authorInput.disabled = anon;
    if (anon) {
      $("gbIdentityPreview").textContent = "🔒 当前已勾选匿名：将以「🕵️ 匿名访客」贴上留言墙";
    } else {
      const name = authorInput.value.trim();
      $("gbIdentityPreview").textContent = name
        ? `✍️ 将以「${name}」的署名贴上留言墙`
        : "💡 留空称呼时也会自动作为「匿名访客」发布";
    }
  }

  async function handleGuestbookSubmit(e) {
    e.preventDefault();
    const content = $("gbContent").value.trim();
    if (!content) {
      showToast("先写下一点内容吧");
      return;
    }
    const isAnonymous = $("gbAnonymous").checked;
    const author = isAnonymous ? "" : $("gbAuthor").value.trim();
    const btn = $("btnPostNote");
    btn.disabled = true;

    try {
      const payload = { content, author, isAnonymous, color: state.noteColor };
      if (state.mode === "cloud") {
        await apiFetch("/messages", { method: "POST", body: JSON.stringify(payload) });
      } else {
        await localBackend.addMessage(payload);
      }
      $("gbContent").value = "";
      await loadMessages();
      showToast("已贴到时光留言墙 📌");
    } catch (err) {
      showToast(err.message || "发布留言失败");
    } finally {
      btn.disabled = false;
    }
  }

  // =========================
  // UPLOAD MODAL (6 Albums)
  // =========================
  function openUploadModal(preferredAlbum) {
    if (!canUpload()) {
      showToast("需要馆长或上传授权才能上传照片哦");
      openAuthModal();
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

    const targetAlbum =
      preferredAlbum && ALBUM_DEFS.some((a) => a.id === preferredAlbum)
        ? preferredAlbum
        : state.currentView === "album" && state.activeAlbum !== "all"
        ? state.activeAlbum
        : "child";

    renderUploadAlbumPicker();
    setUploadCategory(targetAlbum);
    updateAgePreview();
    $("uploadModal").classList.remove("hidden");
  }

  function closeUploadModal() {
    state.selectedFiles.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    state.selectedFiles = [];
    $("uploadModal").classList.add("hidden");
  }

  function renderUploadAlbumPicker() {
    const grid = $("uploadAlbumGrid");
    grid.innerHTML = ALBUM_DEFS.map((a) => {
      const m = getAlbumMeta(a.id);
      return `
        <button type="button" class="album-pick-btn ${state.uploadCategory === a.id ? "active" : ""}" data-upcat="${a.id}">
          ${m.icon} 《${escapeHtml(m.title)}》
          <span class="sub">${escapeHtml(m.subtitle)}</span>
        </button>
      `;
    }).join("");
    grid.querySelectorAll("[data-upcat]").forEach((btn) => {
      btn.addEventListener("click", () => setUploadCategory(btn.dataset.upcat));
    });
  }

  function setUploadCategory(cat) {
    state.uploadCategory = cat;
    $("uploadModal").dataset.category = cat;
    $("uploadAlbumGrid")
      .querySelectorAll("[data-upcat]")
      .forEach((b) => b.classList.toggle("active", b.dataset.upcat === cat));

    if (cat === "milestones") {
      $("upMilestone").checked = true;
    }

    const def = ALBUM_DEFS.find((a) => a.id === cat) || ALBUM_DEFS[0];
    $("quickTags").innerHTML = def.tags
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
    const pill = $("agePreviewPill");
    if (state.uploadCategory === "child" && state.config.childBirthday && $("upDate").value) {
      const age = calcChildAge(state.config.childBirthday, $("upDate").value);
      if (age) {
        pill.textContent = `此时${state.config.childName || "小宝"} ${age}`;
        pill.classList.remove("hidden");
        return;
      }
    }
    pill.classList.add("hidden");
  }

  async function addSelectedFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return showToast("请选择图片文件哦");
    const remaining = 9 - state.selectedFiles.length;
    if (remaining <= 0) return showToast("单次最多同时选 9 张照片哦");
    for (const file of files.slice(0, remaining)) {
      const exifDate = await extractExifDate(file);
      state.selectedFiles.push({
        file,
        previewUrl: URL.createObjectURL(file),
        takenDate: exifDate || todayISO(),
      });
    }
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
    if (state.selectedFiles.length === 0) return showToast("请先选择要上传的照片哦");

    const category = state.uploadCategory || "child";
    const title = $("upTitle").value.trim();
    const story = $("upStory").value.trim();
    const chosenDate = $("upDate").value || todayISO();
    const location = $("upLocation").value.trim();
    const tag = $("upTag").value.trim();
    const isMilestone = $("upMilestone").checked || category === "milestones";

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
          await apiFetch("/photos", { method: "POST", body: JSON.stringify(payload) });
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
    const meta = getAlbumMeta(p.category);
    $("lbCounter").textContent = `${state.lightboxIndex + 1} / ${state.filteredPhotos.length}`;
    $("lbImg").src = mediaUrl(p, "full");
    $("lbTitle").textContent = p.title || formatDateCN(p.takenDate);

    const metaBits = [`📅 ${formatDateCN(p.takenDate)}`, `${meta.icon} 《${meta.title}》`];
    if (p.category === "child") {
      const age = calcChildAge(state.config.childBirthday, p.takenDate);
      if (age) metaBits.push(`🌱 ${state.config.childName || "小宝"} ${age}`);
    }
    if (p.location) metaBits.push(`📍 ${p.location}`);
    if (p.tag) metaBits.push(`# ${p.tag}`);
    if (p.uploadedBy) metaBits.push(`📷 ${p.uploadedBy}`);
    if (p.isMilestone) metaBits.push("🌟 重要里程碑");

    $("lbSub").innerHTML = metaBits.map((b) => `<span>${escapeHtml(b)}</span>`).join("");
    $("lbStory").textContent = p.story || "";
    $("lbStory").classList.toggle("hidden", !p.story);
    $("lbLikeCount").textContent = p.likes || 0;

    $("lbEditBtn").classList.toggle("hidden", !canUpload());
    $("lbDeleteBtn").classList.toggle("hidden", !isMainAdmin());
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
    $("editCategory").innerHTML = ALBUM_DEFS.map((a) => {
      const m = getAlbumMeta(a.id);
      return `<option value="${a.id}">${m.icon} 《${escapeHtml(m.title)}》(${escapeHtml(m.subtitle)})</option>`;
    }).join("");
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
  async function loadUploaders() {
    const listEl = $("uploaderList");
    if (!listEl) return;
    listEl.innerHTML = `<div class="uploader-empty">加载授权名单中...</div>`;
    try {
      const res =
        state.mode === "cloud" ? await apiFetch("/uploaders") : await localBackend.listUploaders();
      const uploaders = res.uploaders || [];
      if (uploaders.length === 0) {
        listEl.innerHTML = `<div class="uploader-empty">暂未添加其他上传授权人，目前仅「主馆长」可上传。</div>`;
        return;
      }
      listEl.innerHTML = uploaders
        .map(
          (u) => `
          <div class="uploader-item">
            <div>
              <strong>📸 ${escapeHtml(u.name)}</strong>
              <span class="uploader-item-meta"> · 已授权</span>
            </div>
            <button type="button" class="uploader-revoke-btn" data-revoke="${escapeHtml(u.id)}">撤销授权</button>
          </div>
        `
        )
        .join("");

      listEl.querySelectorAll("[data-revoke]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.revoke;
          if (!confirm("确定撤销此人的上传权限吗？撤销后对方只能看不能传。")) return;
          try {
            if (state.mode === "cloud") {
              await apiFetch(`/uploaders/${encodeURIComponent(id)}`, { method: "DELETE" });
            } else {
              await localBackend.deleteUploader(id);
            }
            await loadUploaders();
            showToast("已撤销该成员的上传权限");
          } catch (err) {
            showToast(err.message || "撤销失败");
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="uploader-empty">${escapeHtml(err.message || "加载失败")}</div>`;
    }
  }

  async function handleAddUploader() {
    const name = $("newUploaderName").value.trim();
    const code = $("newUploaderCode").value.trim();
    if (!name) return showToast("请先输入授权人称呼（如：妈妈）");
    if (code.length < 3) return showToast("专属授权码至少需要 3 位哦");
    const btn = $("btnAddUploader");
    btn.disabled = true;
    try {
      if (state.mode === "cloud") {
        await apiFetch("/uploaders", {
          method: "POST",
          body: JSON.stringify({ name, code }),
        });
      } else {
        await localBackend.addUploader(name, code);
      }
      $("newUploaderName").value = "";
      $("newUploaderCode").value = "";
      await loadUploaders();
      showToast(`已授权「${name}」上传照片 📸`);
    } catch (err) {
      showToast(err.message || "添加授权失败");
    } finally {
      btn.disabled = false;
    }
  }

  function openSettingsModal() {
    if (!isMainAdmin()) return;
    $("cfgSiteName").value = state.config.siteName || "时光馆";
    $("cfgSubtitle").value = state.config.subtitle || "";
    $("cfgChildName").value = state.config.childName || "";
    $("cfgBirthday").value = state.config.childBirthday || "";
    $("cfgPublicView").checked = state.config.allowPublicView !== false;
    $("cfgViewerPass").value = "";
    $("cfgAdminPass").value = "";
    $("newUploaderName").value = "";
    $("newUploaderCode").value = "";

    $("albumRenameList").innerHTML = ALBUM_DEFS.map((a) => {
      const m = getAlbumMeta(a.id);
      return `
        <div class="album-rename-row">
          <input type="text" class="form-input" data-altitle="${a.id}" value="${escapeHtml(m.title)}" placeholder="书名" maxlength="16" />
          <input type="text" class="form-input" data-alsub="${a.id}" value="${escapeHtml(m.subtitle)}" placeholder="副标题" maxlength="24" />
        </div>
      `;
    }).join("");

    const used = state.stats.totalBytes || 0;
    const quota = 1024 * 1024 * 1024;
    const pct = Math.min(100, (used / quota) * 100);
    $("storageSummary").textContent = `已珍藏 ${state.stats.total || 0} 张照片 · 已用云端空间 ${formatBytes(used)} / 1 GB (${pct.toFixed(2)}%)`;
    $("storageBarFill").style.width = `${Math.max(pct, used > 0 ? 2 : 0)}%`;
    $("settingsModal").classList.remove("hidden");
    loadUploaders();
  }

  async function handleSettingsSubmit(e) {
    e.preventDefault();
    const albums = {};
    ALBUM_DEFS.forEach((a) => {
      const tEl = document.querySelector(`[data-altitle="${a.id}"]`);
      const sEl = document.querySelector(`[data-alsub="${a.id}"]`);
      albums[a.id] = {
        title: tEl ? tEl.value.trim() || a.defaultTitle : a.defaultTitle,
        subtitle: sEl ? sEl.value.trim() || a.defaultSubtitle : a.defaultSubtitle,
      };
    });

    const payload = {
      siteName: $("cfgSiteName").value.trim() || "时光馆",
      subtitle: $("cfgSubtitle").value.trim(),
      childName: $("cfgChildName").value.trim() || "小宝",
      childBirthday: $("cfgBirthday").value.trim(),
      allowPublicView: $("cfgPublicView").checked,
      albums,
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
      renderBookshelf();
      if (state.currentView === "album") {
        renderAlbumBanner();
        renderAlbumQuickSwitch();
        renderPhotos();
      }
      showToast("时光馆设置已保存 🌿");
    } catch (err) {
      showToast(err.message || "保存失败");
    }
  }

  // =========================
  // DANDELIONS ANIMATION
  // =========================
  function startDandelions() {
    const canvas = $("dandelionCanvas");
    if (!canvas) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    let w = 0;
    let h = 0;
    const seeds = [];

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      w = canvas.width = Math.max(300, rect.width);
      h = canvas.height = Math.max(240, rect.height);
    }
    resize();
    window.addEventListener("resize", resize);

    for (let i = 0; i < 20; i++) {
      seeds.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 1.4 + Math.random() * 2.2,
        vx: 0.25 + Math.random() * 0.5,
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
    $("gateForm").addEventListener("submit", handleLogin);
    $("btnEye").addEventListener("click", () => {
      const inp = $("passInput");
      inp.type = inp.type === "password" ? "text" : "password";
    });

    $("btnBrandHome").addEventListener("click", showHomeView);
    $("btnBackShelf").addEventListener("click", showHomeView);
    $("btnViewAllMemories").addEventListener("click", () => openAlbum("all"));
    $("btnRecentMore").addEventListener("click", () => openAlbum("all"));

    $("btnMusic").addEventListener("click", () => soundEngine.cycle());
    $("btnJumpGuestbook").addEventListener("click", () => {
      if (state.currentView !== "home") showHomeView();
      setTimeout(() => {
        $("guestbookSection").scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    });

    $("btnTopUpload").addEventListener("click", () => openUploadModal());
    $("fabUpload").addEventListener("click", () => openUploadModal());
    $("btnAlbumUpload").addEventListener("click", () => openUploadModal(state.activeAlbum));
    $("btnSettings").addEventListener("click", openSettingsModal);
    $("btnAddUploader").addEventListener("click", handleAddUploader);
    $("btnLoginModal").addEventListener("click", openAuthModal);
    $("closeAuthModal").addEventListener("click", () => $("authModal").classList.add("hidden"));
    $("cancelAuthModal").addEventListener("click", () => $("authModal").classList.add("hidden"));
    $("btnAuthModalEye").addEventListener("click", () => {
      const inp = $("authModalInput");
      inp.type = inp.type === "password" ? "text" : "password";
    });
    $("authModalForm").addEventListener("submit", handleAuthModalSubmit);

    $("btnLogout").addEventListener("click", () => {
      soundEngine.mode = "off";
      soundEngine.stop();
      soundEngine.updateUI();
      clearSession();
      if (state.config.allowPublicView !== false) {
        updateRoleUI();
        renderPhotos();
        renderGuestbook();
        showToast("已退出登录，当前为访客浏览模式");
      } else {
        showGate();
        showToast("已锁上时光木门");
      }
    });

    $("rolePill").addEventListener("click", () => {
      if (!canUpload()) {
        openAuthModal();
      }
    });

    // Guestbook events
    $("gbAnonymous").addEventListener("change", updateGuestbookIdentityPreview);
    $("gbAuthor").addEventListener("input", updateGuestbookIdentityPreview);
    document.querySelectorAll(".color-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        state.noteColor = dot.dataset.color;
        document.querySelectorAll(".color-dot").forEach((d) => d.classList.toggle("active", d === dot));
      });
    });
    $("guestbookForm").addEventListener("submit", handleGuestbookSubmit);

    // Search & view toggle
    $("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderPhotos();
    });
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
    $("upDate").addEventListener("change", () => {
      state.dateManuallyEdited = true;
      updateAgePreview();
    });
    $("upFileInput").addEventListener("change", (e) => addSelectedFiles(e.target.files));
    $("uploadForm").addEventListener("submit", handleUploadSubmit);

    const dz = $("dropzone");
    ["dragenter", "dragover"].forEach((ev) =>
      dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("dragover"); })
    );
    ["dragleave", "drop"].forEach((ev) =>
      dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("dragover"); })
    );
    dz.addEventListener("drop", (e) => addSelectedFiles(e.dataTransfer.files));

    // Settings & Edit modals
    $("closeSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
    $("cancelSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
    $("settingsForm").addEventListener("submit", handleSettingsSubmit);

    $("closeEdit").addEventListener("click", () => $("editModal").classList.add("hidden"));
    $("cancelEdit").addEventListener("click", () => $("editModal").classList.add("hidden"));
    $("editForm").addEventListener("submit", handleEditSubmit);

    // Lightbox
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
