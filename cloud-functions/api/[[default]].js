/**
 * 时光馆 - Cloud Function Catch-All API (/api/*)
 * Powered by EdgeOne Pages Blob Storage (@edgeone/pages-blob)
 */
import { getStore } from "@edgeone/pages-blob";
import crypto from "node:crypto";

const STORE_NAME = "shiguangguan";
const CONFIG_KEY = "data/config.json";
const PHOTOS_KEY = "data/photos.json";
const MESSAGES_KEY = "data/guestbook.json";

const VALID_CATEGORIES = ["child", "family", "travel", "friends", "food", "milestones"];
const VALID_NOTE_COLORS = ["cream", "sage", "pink", "sky"];

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getBlobStore() {
  return getStore(STORE_NAME);
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      ...extraHeaders,
    },
  });
}

function hashPasscode(passcode, salt) {
  return crypto
    .createHash("sha256")
    .update(`${salt}:${String(passcode).trim()}`)
    .digest("hex");
}

function createToken(role, secret) {
  const payload = Buffer.from(
    JSON.stringify({
      role,
      exp: Date.now() + TOKEN_TTL_MS,
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed || !parsed.role || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractToken(request, url) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  const queryToken = url.searchParams.get("token");
  if (queryToken) return queryToken.trim();
  return null;
}

function publicConfig(cfg) {
  return {
    siteName: cfg.siteName || "时光馆",
    subtitle: cfg.subtitle || "在微风与阳光里，珍藏全家的温暖瞬间",
    childName: cfg.childName || "小宝",
    childBirthday: cfg.childBirthday || "",
    albums: cfg.albums && typeof cfg.albums === "object" ? cfg.albums : {},
    updatedAt: cfg.updatedAt || cfg.createdAt,
  };
}

async function loadOrInitConfig(store) {
  let cfg = await store.get(CONFIG_KEY, { type: "json", consistency: "strong" });
  if (cfg && cfg.secret && cfg.adminPassHash && cfg.viewerPassHash) {
    return cfg;
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const secret = crypto.randomBytes(32).toString("hex");
  cfg = {
    siteName: "时光馆",
    subtitle: "在微风与阳光里，珍藏全家的温暖瞬间",
    childName: "小宝",
    childBirthday: "",
    salt,
    secret,
    viewerPassHash: hashPasscode("2026", salt),
    adminPassHash: hashPasscode("8888", salt),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await store.setJSON(CONFIG_KEY, cfg, { consistency: "strong" });
  return cfg;
}

async function loadPhotos(store) {
  const data = await store.get(PHOTOS_KEY, { type: "json", consistency: "strong" });
  return Array.isArray(data) ? data : [];
}

async function loadMessages(store) {
  const data = await store.get(MESSAGES_KEY, { type: "json", consistency: "strong" });
  return Array.isArray(data) ? data : [];
}

function normalizeCategory(cat, fallback = "child") {
  const val = String(cat || "").trim();
  return VALID_CATEGORIES.includes(val) ? val : fallback;
}

function sanitizeAlbumsPatch(raw) {
  if (!raw || typeof raw !== "object") return undefined;
  const out = {};
  for (const key of VALID_CATEGORIES) {
    if (raw[key] && typeof raw[key] === "object") {
      const title = String(raw[key].title || "").trim().slice(0, 16);
      const subtitle = String(raw[key].subtitle || "").trim().slice(0, 24);
      if (title || subtitle) {
        out[key] = {};
        if (title) out[key].title = title;
        if (subtitle) out[key].subtitle = subtitle;
      }
    }
  }
  return out;
}

function sortPhotos(photos) {
  return photos.sort((a, b) => {
    const da = a.takenDate || "";
    const db = b.takenDate || "";
    if (db !== da) return db.localeCompare(da);
    return (b.createdAt || "").localeCompare(a.createdAt || "");
  });
}

function base64ToArrayBuffer(b64) {
  const clean = String(b64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
  const buf = Buffer.from(clean, "base64");
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return jsonResponse({ ok: true }, 204);
  }

  const path = url.pathname.replace(/^\/api/, "") || "/";

  try {
    const store = getBlobStore();
    const cfg = await loadOrInitConfig(store);

    // 1. Public health / branding endpoint (no private photo data)
    if (path === "/health" && method === "GET") {
      return jsonResponse({
        ok: true,
        mode: "cloud",
        config: publicConfig(cfg),
      });
    }

    // 2. Login endpoint
    if (path === "/auth/login" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "").trim();
      if (!passcode) {
        return jsonResponse({ error: "请输入家庭口令" }, 400);
      }
      const hashed = hashPasscode(passcode, cfg.salt);
      let role = null;
      if (hashed === cfg.adminPassHash) {
        role = "admin";
      } else if (hashed === cfg.viewerPassHash) {
        role = "viewer";
      }
      if (!role) {
        return jsonResponse({ error: "口令不对哦，再试一次吧" }, 401);
      }
      const token = createToken(role, cfg.secret);
      return jsonResponse({
        ok: true,
        role,
        token,
        config: publicConfig(cfg),
      });
    }

    // All routes below require valid session token
    const token = extractToken(request, url);
    const session = verifyToken(token, cfg.secret);
    if (!session) {
      return jsonResponse({ error: "请先输入家庭口令进入时光馆" }, 401);
    }

    // 3. Verify current session
    if (path === "/auth/me" && method === "GET") {
      return jsonResponse({
        ok: true,
        role: session.role,
        config: publicConfig(cfg),
      });
    }

    // 4. Serve protected photo media: GET /api/media/:kind/:id
    const mediaMatch = path.match(/^\/media\/(full|thumb)\/([a-zA-Z0-9_-]+)$/);
    if (mediaMatch && method === "GET") {
      const [, kind, id] = mediaMatch;
      const key = `media/${kind}/${id}.jpg`;
      const arrayBuffer = await store.get(key, { type: "arrayBuffer" });
      if (!arrayBuffer) {
        return new Response("Photo not found", { status: 404 });
      }
      return new Response(arrayBuffer, {
        status: 200,
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, max-age=31536000, immutable",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    // 5. List photos: GET /api/photos
    if (path === "/photos" && method === "GET") {
      const photos = sortPhotos(await loadPhotos(store));
      const totalBytes = photos.reduce((sum, p) => sum + (Number(p.bytes) || 0), 0);
      const counts = {
        child: photos.filter((p) => p.category === "child").length,
        family: photos.filter((p) => p.category === "family").length,
        travel: photos.filter((p) => p.category === "travel").length,
        friends: photos.filter((p) => p.category === "friends").length,
        food: photos.filter((p) => p.category === "food").length,
        milestones: photos.filter((p) => p.category === "milestones" || p.isMilestone).length,
      };
      return jsonResponse({
        ok: true,
        role: session.role,
        config: publicConfig(cfg),
        photos,
        stats: {
          total: photos.length,
          counts,
          childCount: counts.child,
          familyCount: counts.family,
          milestoneCount: counts.milestones,
          totalBytes,
        },
      });
    }

    // 6. Upload photo: POST /api/photos (admin only)
    if (path === "/photos" && method === "POST") {
      if (session.role !== "admin") {
        return jsonResponse({ error: "需要馆长口令才能上传照片哦" }, 403);
      }
      const body = await request.json();
      if (!body.fullBase64 || !body.thumbBase64) {
        return jsonResponse({ error: "缺少照片数据" }, 400);
      }

      const id = `p_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const fullBuf = base64ToArrayBuffer(body.fullBase64);
      const thumbBuf = base64ToArrayBuffer(body.thumbBase64);

      if (fullBuf.byteLength > 4 * 1024 * 1024) {
        return jsonResponse({ error: "单张压缩后图片过大，请重试" }, 413);
      }

      await store.set(`media/full/${id}.jpg`, fullBuf);
      await store.set(`media/thumb/${id}.jpg`, thumbBuf);

      const now = new Date().toISOString();
      const photo = {
        id,
        category: normalizeCategory(body.category, "child"),
        title: String(body.title || "").trim().slice(0, 60),
        story: String(body.story || "").trim().slice(0, 600),
        takenDate: String(body.takenDate || now.slice(0, 10)).slice(0, 10),
        location: String(body.location || "").trim().slice(0, 40),
        tag: String(body.tag || "").trim().slice(0, 20),
        isMilestone: Boolean(body.isMilestone),
        width: Number(body.width) || 1200,
        height: Number(body.height) || 900,
        bytes: fullBuf.byteLength + thumbBuf.byteLength,
        likes: 0,
        createdAt: now,
        updatedAt: now,
      };

      const photos = await loadPhotos(store);
      photos.unshift(photo);
      sortPhotos(photos);
      await store.setJSON(PHOTOS_KEY, photos, { consistency: "strong" });

      return jsonResponse({ ok: true, photo }, 201);
    }

    // 7. Like photo: POST /api/photos/:id/like (viewer & admin)
    const likeMatch = path.match(/^\/photos\/([a-zA-Z0-9_-]+)\/like$/);
    if (likeMatch && method === "POST") {
      const id = likeMatch[1];
      const photos = await loadPhotos(store);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) return jsonResponse({ error: "未找到该照片" }, 404);
      photos[idx].likes = (Number(photos[idx].likes) || 0) + 1;
      await store.setJSON(PHOTOS_KEY, photos, { consistency: "strong" });
      return jsonResponse({ ok: true, likes: photos[idx].likes });
    }

    // 8. Update / Delete photo: /api/photos/:id (admin only)
    const photoMatch = path.match(/^\/photos\/([a-zA-Z0-9_-]+)$/);
    if (photoMatch && method === "PUT") {
      if (session.role !== "admin") {
        return jsonResponse({ error: "需要馆长口令才能编辑" }, 403);
      }
      const id = photoMatch[1];
      const body = await request.json();
      const photos = await loadPhotos(store);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) return jsonResponse({ error: "未找到该照片" }, 404);

      const cur = photos[idx];
      photos[idx] = {
        ...cur,
        category: body.category !== undefined ? normalizeCategory(body.category, cur.category) : cur.category,
        title: body.title !== undefined ? String(body.title).trim().slice(0, 60) : cur.title,
        story: body.story !== undefined ? String(body.story).trim().slice(0, 600) : cur.story,
        takenDate: body.takenDate !== undefined ? String(body.takenDate).slice(0, 10) : cur.takenDate,
        location: body.location !== undefined ? String(body.location).trim().slice(0, 40) : cur.location,
        tag: body.tag !== undefined ? String(body.tag).trim().slice(0, 20) : cur.tag,
        isMilestone: body.isMilestone !== undefined ? Boolean(body.isMilestone) : cur.isMilestone,
        updatedAt: new Date().toISOString(),
      };
      sortPhotos(photos);
      await store.setJSON(PHOTOS_KEY, photos, { consistency: "strong" });
      return jsonResponse({ ok: true, photo: photos.find((p) => p.id === id) });
    }

    if (photoMatch && method === "DELETE") {
      if (session.role !== "admin") {
        return jsonResponse({ error: "需要馆长口令才能删除" }, 403);
      }
      const id = photoMatch[1];
      const photos = await loadPhotos(store);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) return jsonResponse({ error: "未找到该照片" }, 404);

      photos.splice(idx, 1);
      await store.setJSON(PHOTOS_KEY, photos, { consistency: "strong" });
      // Clean up binary blobs best-effort
      await Promise.allSettled([
        store.delete(`media/full/${id}.jpg`),
        store.delete(`media/thumb/${id}.jpg`),
      ]);
      return jsonResponse({ ok: true, deletedId: id });
    }

    // 9. Update site config & passcodes: PUT /api/config (admin only)
    if (path === "/config" && method === "PUT") {
      if (session.role !== "admin") {
        return jsonResponse({ error: "需要馆长口令才能修改设置" }, 403);
      }
      const body = await request.json();
      const albumsPatch = sanitizeAlbumsPatch(body.albums);
      const updated = {
        ...cfg,
        siteName: body.siteName !== undefined ? String(body.siteName).trim().slice(0, 24) || "时光馆" : cfg.siteName,
        subtitle: body.subtitle !== undefined ? String(body.subtitle).trim().slice(0, 60) : cfg.subtitle,
        childName: body.childName !== undefined ? String(body.childName).trim().slice(0, 20) || "宝贝" : cfg.childName,
        childBirthday: body.childBirthday !== undefined ? String(body.childBirthday).trim().slice(0, 10) : cfg.childBirthday,
        albums: albumsPatch !== undefined ? albumsPatch : cfg.albums || {},
        updatedAt: new Date().toISOString(),
      };
      if (body.viewerPasscode && String(body.viewerPasscode).trim().length >= 3) {
        updated.viewerPassHash = hashPasscode(String(body.viewerPasscode).trim(), cfg.salt);
      }
      if (body.adminPasscode && String(body.adminPasscode).trim().length >= 3) {
        updated.adminPassHash = hashPasscode(String(body.adminPasscode).trim(), cfg.salt);
      }
      await store.setJSON(CONFIG_KEY, updated, { consistency: "strong" });
      return jsonResponse({ ok: true, config: publicConfig(updated) });
    }

    // 10. Guestbook / 留言墙: GET /api/messages (viewer & admin)
    if (path === "/messages" && method === "GET") {
      const messages = await loadMessages(store);
      messages.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      return jsonResponse({ ok: true, messages });
    }

    // 11. Guestbook / 留言墙: POST /api/messages (viewer & admin, supports anonymous)
    if (path === "/messages" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const content = String(body.content || "").trim().slice(0, 300);
      if (!content) {
        return jsonResponse({ error: "请写下一句温暖的留言再贴上去哦" }, 400);
      }
      const rawAuthor = String(body.author || "").trim().slice(0, 20);
      const isAnonymous = Boolean(body.isAnonymous) || !rawAuthor;
      const color = VALID_NOTE_COLORS.includes(body.color) ? body.color : "cream";

      const msg = {
        id: `m_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        content,
        author: isAnonymous ? "" : rawAuthor,
        isAnonymous,
        color,
        likes: 0,
        createdAt: new Date().toISOString(),
      };

      const messages = await loadMessages(store);
      messages.unshift(msg);
      await store.setJSON(MESSAGES_KEY, messages, { consistency: "strong" });
      return jsonResponse({ ok: true, message: msg }, 201);
    }

    // 12. Guestbook like: POST /api/messages/:id/like (viewer & admin)
    const msgLikeMatch = path.match(/^\/messages\/([a-zA-Z0-9_-]+)\/like$/);
    if (msgLikeMatch && method === "POST") {
      const id = msgLikeMatch[1];
      const messages = await loadMessages(store);
      const idx = messages.findIndex((m) => m.id === id);
      if (idx === -1) return jsonResponse({ error: "未找到该留言" }, 404);
      messages[idx].likes = (Number(messages[idx].likes) || 0) + 1;
      await store.setJSON(MESSAGES_KEY, messages, { consistency: "strong" });
      return jsonResponse({ ok: true, likes: messages[idx].likes });
    }

    // 13. Guestbook delete: DELETE /api/messages/:id (admin only)
    const msgDeleteMatch = path.match(/^\/messages\/([a-zA-Z0-9_-]+)$/);
    if (msgDeleteMatch && method === "DELETE") {
      if (session.role !== "admin") {
        return jsonResponse({ error: "需要馆长口令才能删除留言" }, 403);
      }
      const id = msgDeleteMatch[1];
      const messages = await loadMessages(store);
      const idx = messages.findIndex((m) => m.id === id);
      if (idx === -1) return jsonResponse({ error: "未找到该留言" }, 404);
      messages.splice(idx, 1);
      await store.setJSON(MESSAGES_KEY, messages, { consistency: "strong" });
      return jsonResponse({ ok: true, deletedId: id });
    }

    return jsonResponse({ error: "接口不存在", path, method }, 404);
  } catch (err) {
    return jsonResponse(
      { error: "服务暂时开小差了", detail: err && err.message ? err.message : String(err) },
      500
    );
  }
}

export default onRequest;
