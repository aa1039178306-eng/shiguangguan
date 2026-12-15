/**
 * 时光馆 - Cloud Function Catch-All API (/api/*)
 * Powered by EdgeOne Pages Blob Storage (@edgeone/pages-blob)
 * 支持：免口令直看（可一键开关）+ 主馆长与被授权家人分级上传权限 + 匿名留言墙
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

function createToken({ role, uid = "", uname = "" }, secret) {
  const payload = Buffer.from(
    JSON.stringify({
      role,
      uid,
      uname,
      exp: Date.now() + TOKEN_TTL_MS,
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token, secret, cfg) {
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
    if (parsed.role === "uploader") {
      const stillValid = (cfg.uploaders || []).some((u) => u.id === parsed.uid);
      if (!stillValid) return null;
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
    allowPublicView: cfg.allowPublicView !== false,
    uploaderCount: Array.isArray(cfg.uploaders) ? cfg.uploaders.length : 0,
    updatedAt: cfg.updatedAt || cfg.createdAt,
  };
}

async function loadOrInitConfig(store) {
  let cfg = await store.get(CONFIG_KEY, { type: "json", consistency: "strong" });
  if (cfg && cfg.secret && cfg.adminPassHash && cfg.viewerPassHash) {
    if (!Array.isArray(cfg.uploaders)) cfg.uploaders = [];
    if (cfg.allowPublicView === undefined) cfg.allowPublicView = true;
    return cfg;
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const secret = crypto.randomBytes(32).toString("hex");
  cfg = {
    siteName: "时光馆",
    subtitle: "在微风与阳光里，珍藏全家的温暖瞬间",
    childName: "小宝",
    childBirthday: "",
    allowPublicView: true,
    uploaders: [],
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
    const allowPublic = cfg.allowPublicView !== false;

    // 1. Public health / branding endpoint
    if (path === "/health" && method === "GET") {
      return jsonResponse({
        ok: true,
        mode: "cloud",
        allowPublicView: allowPublic,
        config: publicConfig(cfg),
      });
    }

    // 2. Login endpoint (admin / authorized uploader / viewer)
    if (path === "/auth/login" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const passcode = String(body.passcode || "").trim();
      if (!passcode) {
        return jsonResponse({ error: "请输入口令或授权码" }, 400);
      }
      const hashed = hashPasscode(passcode, cfg.salt);
      let role = null;
      let uid = "";
      let uname = "";

      if (hashed === cfg.adminPassHash) {
        role = "admin";
        uid = "admin";
        uname = "主馆长";
      } else {
        const matchedUploader = (cfg.uploaders || []).find((u) => u.codeHash === hashed);
        if (matchedUploader) {
          role = "uploader";
          uid = matchedUploader.id;
          uname = matchedUploader.name;
        } else if (hashed === cfg.viewerPassHash) {
          role = "viewer";
          uid = "viewer";
          uname = "家人";
        }
      }

      if (!role) {
        return jsonResponse({ error: "口令或授权码不对哦，再试一次吧" }, 401);
      }
      const token = createToken({ role, uid, uname }, cfg.secret);
      return jsonResponse({
        ok: true,
        role,
        uname,
        token,
        config: publicConfig(cfg),
      });
    }

    const token = extractToken(request, url);
    const session = verifyToken(token, cfg.secret, cfg);

    // 3. Verify current session (strictly requires valid session)
    if (path === "/auth/me" && method === "GET") {
      if (!session) {
        return jsonResponse({ error: "登录状态已过期，请重新登录" }, 401);
      }
      return jsonResponse({
        ok: true,
        role: session.role,
        uname: session.uname || "",
        config: publicConfig(cfg),
      });
    }

    const canRead = allowPublic || Boolean(session);
    const canUpload = Boolean(session && (session.role === "admin" || session.role === "uploader"));
    const isAdmin = Boolean(session && session.role === "admin");

    if (!canRead) {
      return jsonResponse({ error: "请先输入家庭口令进入时光馆" }, 401);
    }

    // 4. Serve photo media: GET /api/media/:kind/:id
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
        role: session ? session.role : "guest",
        uname: session ? session.uname || "" : "",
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

    // 6. Upload photo: POST /api/photos (admin & authorized uploaders only)
    if (path === "/photos" && method === "POST") {
      if (!canUpload) {
        return jsonResponse({ error: "只有主馆长或已授权的家人才能上传照片哦" }, 403);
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
        uploadedBy: session.uname || "",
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

    // 7. Like photo: POST /api/photos/:id/like (anyone who can read)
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

    // 8. Update / Delete photo: /api/photos/:id
    const photoMatch = path.match(/^\/photos\/([a-zA-Z0-9_-]+)$/);
    if (photoMatch && method === "PUT") {
      if (!canUpload) {
        return jsonResponse({ error: "需要馆长或上传授权才能编辑照片" }, 403);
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
      if (!isAdmin) {
        return jsonResponse({ error: "需要主馆长权限才能删除照片" }, 403);
      }
      const id = photoMatch[1];
      const photos = await loadPhotos(store);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) return jsonResponse({ error: "未找到该照片" }, 404);

      photos.splice(idx, 1);
      await store.setJSON(PHOTOS_KEY, photos, { consistency: "strong" });
      await Promise.allSettled([
        store.delete(`media/full/${id}.jpg`),
        store.delete(`media/thumb/${id}.jpg`),
      ]);
      return jsonResponse({ ok: true, deletedId: id });
    }

    // 9. Update site config & passcodes: PUT /api/config (main admin only)
    if (path === "/config" && method === "PUT") {
      if (!isAdmin) {
        return jsonResponse({ error: "需要主馆长权限才能修改设置" }, 403);
      }
      const body = await request.json();
      const albumsPatch = sanitizeAlbumsPatch(body.albums);
      const updated = {
        ...cfg,
        siteName: body.siteName !== undefined ? String(body.siteName).trim().slice(0, 24) || "时光馆" : cfg.siteName,
        subtitle: body.subtitle !== undefined ? String(body.subtitle).trim().slice(0, 60) : cfg.subtitle,
        childName: body.childName !== undefined ? String(body.childName).trim().slice(0, 20) || "小宝" : cfg.childName,
        childBirthday: body.childBirthday !== undefined ? String(body.childBirthday).trim().slice(0, 10) : cfg.childBirthday,
        allowPublicView: typeof body.allowPublicView === "boolean" ? body.allowPublicView : cfg.allowPublicView !== false,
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

    // 10. Uploader management: GET/POST/DELETE /api/uploaders (main admin only)
    if (path === "/uploaders" && method === "GET") {
      if (!isAdmin) {
        return jsonResponse({ error: "需要主馆长权限才能查看授权名单" }, 403);
      }
      const list = (cfg.uploaders || []).map((u) => ({
        id: u.id,
        name: u.name,
        createdAt: u.createdAt,
      }));
      return jsonResponse({ ok: true, uploaders: list });
    }

    if (path === "/uploaders" && method === "POST") {
      if (!isAdmin) {
        return jsonResponse({ error: "需要主馆长权限才能添加上传授权" }, 403);
      }
      const body = await request.json().catch(() => ({}));
      const name = String(body.name || "").trim().slice(0, 16);
      const code = String(body.code || "").trim();
      if (!name) return jsonResponse({ error: "请填写授权人称呼（如：妈妈 / 爸爸）" }, 400);
      if (code.length < 3) return jsonResponse({ error: "专属授权码至少需要 3 位" }, 400);

      const codeHash = hashPasscode(code, cfg.salt);
      if (codeHash === cfg.adminPassHash || codeHash === cfg.viewerPassHash) {
        return jsonResponse({ error: "授权码不能和主馆长或进门查看口令重复" }, 400);
      }
      if ((cfg.uploaders || []).some((u) => u.codeHash === codeHash)) {
        return jsonResponse({ error: "这个授权码已经被其他人用过了，请换一个" }, 400);
      }

      const newUploader = {
        id: `u_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        name,
        codeHash,
        createdAt: new Date().toISOString(),
      };
      const updated = {
        ...cfg,
        uploaders: [...(cfg.uploaders || []), newUploader],
        updatedAt: new Date().toISOString(),
      };
      await store.setJSON(CONFIG_KEY, updated, { consistency: "strong" });
      return jsonResponse(
        {
          ok: true,
          uploader: { id: newUploader.id, name: newUploader.name, createdAt: newUploader.createdAt },
        },
        201
      );
    }

    const uploaderDelMatch = path.match(/^\/uploaders\/([a-zA-Z0-9_-]+)$/);
    if (uploaderDelMatch && method === "DELETE") {
      if (!isAdmin) {
        return jsonResponse({ error: "需要主馆长权限才能撤销授权" }, 403);
      }
      const id = uploaderDelMatch[1];
      const nextUploaders = (cfg.uploaders || []).filter((u) => u.id !== id);
      if (nextUploaders.length === (cfg.uploaders || []).length) {
        return jsonResponse({ error: "未找到该授权人" }, 404);
      }
      const updated = {
        ...cfg,
        uploaders: nextUploaders,
        updatedAt: new Date().toISOString(),
      };
      await store.setJSON(CONFIG_KEY, updated, { consistency: "strong" });
      return jsonResponse({ ok: true, deletedId: id });
    }

    // 11. Guestbook / 留言墙: GET /api/messages (anyone who can read)
    if (path === "/messages" && method === "GET") {
      const messages = await loadMessages(store);
      messages.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      return jsonResponse({ ok: true, messages });
    }

    // 12. Guestbook / 留言墙: POST /api/messages (anyone who can read, supports anonymous)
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

    // 13. Guestbook like: POST /api/messages/:id/like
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

    // 14. Guestbook delete: DELETE /api/messages/:id (main admin only)
    const msgDeleteMatch = path.match(/^\/messages\/([a-zA-Z0-9_-]+)$/);
    if (msgDeleteMatch && method === "DELETE") {
      if (!isAdmin) {
        return jsonResponse({ error: "需要主馆长权限才能删除留言" }, 403);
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
