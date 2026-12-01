// 자기앞엽서 PC 보기·인쇄. 서버 없음: 구글 드라이브 앱 전용 폴더에서 보기 묶음(jagiap-view.jgap)을 내려받아
// 브라우저 안에서 백업 비밀번호로 풀고(앱의 CryptoBox v2 와 같은 형식), 앱 「만들기」와 같은 인쇄 HTML 을 보여 준다.
"use strict";
(() => {
  const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
  const API = "https://www.googleapis.com/drive/v3";
  const VIEW_NAME = "jagiap-view.jgap";
  const BASE = "https://jagiap.local/";
  const $ = (id) => document.getElementById(id);
  // 기다리는 동안·알림: 꾸벅이는 친구와 한 문장 (앱 WaitingFriend 와 같게)
  const calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, calm ? 0 : ms));
  function msg(t, busy = false, art = "owl_0") {
    $("msg").textContent = t || "";
    $("wait").hidden = !t;
    $("wait").classList.toggle("busy", busy);
    $("wait-art").src = "img/" + art + ".webp";
  }

  let token = null;
  let encrypted = null; // 내려받은 암호문 (ArrayBuffer)
  let urls = [];        // 만든 blob 주소 (닫을 때 정리)

  // ---- 1. 구글 로그인 (토큰만, 앱 전용 폴더 권한 하나) ------------------------------------
  let tokenClient = null;
  window.gisReady = () => {
    if (tokenClient) return;
    if (!window.JAGIAP_CLIENT_ID || window.JAGIAP_CLIENT_ID.startsWith("여기에")) {
      msg("아직 설정 중이에요 (구글 클라이언트 ID 가 없어요).");
      return;
    }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: window.JAGIAP_CLIENT_ID,
      scope: SCOPE,
      callback: async (r) => {
        if (r.error) { msg("구글 허락을 받지 못했어요."); return; }
        token = r.access_token;
        await fetchView();
      },
    });
  };
  // 구글 스크립트가 다 오면 준비 (페이지 보안 정책상 onload 속성 대신 여기서 기다린다)
  const gisLoaded = () => !!(window.google && google.accounts && google.accounts.oauth2);
  let waited = 0;
  const wait = setInterval(() => {
    waited += 200;
    if (gisLoaded()) { clearInterval(wait); window.gisReady(); }
    else if (waited >= 15000) { clearInterval(wait); msg("구글 로그인을 불러오지 못했어요. 광고 차단 확장을 잠시 끄고 새로고침해 주세요."); }
  }, 200);
  $("login").onclick = () => {
    if (!tokenClient && gisLoaded()) window.gisReady();
    if (!tokenClient) { msg("구글 로그인을 불러오는 중이에요. 잠시 뒤 다시 눌러 주세요."); return; }
    tokenClient.requestAccessToken();
  };

  async function drive(path) {
    const r = await fetch(API + path, { headers: { Authorization: "Bearer " + token } });
    if (r.status === 401 || r.status === 403) throw new Error("구글 연결이 끊겼어요. 다시 들어가 주세요.");
    if (!r.ok) throw new Error("드라이브 응답 " + r.status);
    return r;
  }

  async function fetchView() {
    try {
      msg("부엉이가 드라이브에서 엽서 상자를 찾고 있어요", true);
      const q = "?spaces=appDataFolder&pageSize=100&orderBy=" + encodeURIComponent("modifiedTime desc") +
        "&fields=" + encodeURIComponent("files(id,name,size,modifiedTime)");
      const files = (await (await drive("/files" + q)).json()).files || [];
      const f = files.find((x) => x.name === VIEW_NAME);
      if (!f) { msg("드라이브에 아직 엽서 상자가 없어요. 폰에서 「지금 백업하기」를 한 번 눌러 주세요."); return; }
      msg("상자를 안고 오는 중이에요", true);
      encrypted = await (await drive("/files/" + encodeURIComponent(f.id) + "?alt=media")).arrayBuffer();
      const d = new Date(f.modifiedTime);
      // 앱의 DateText 와 같게: "12월 1일", 올해가 아니면 해 먼저
      const md = (d.getMonth() + 1) + "월 " + d.getDate() + "일";
      $("made").textContent = "(" + (d.getFullYear() === new Date().getFullYear() ? md : d.getFullYear() + "년 " + md) + " 백업)";
      $("step-login").hidden = true;
      $("mail-pick").hidden = true;
      $("step-pw").hidden = false;
      $("pw").focus();
      msg("");
    } catch (e) { msg(e.message); }
  }

  // ---- 2. 암호 풀기 (PBKDF2-HMAC-SHA256 → AES-256-GCM 조각, 앱과 같은 v2 형식) -------------
  async function deriveKey(pwBytes, salt, iterations) {
    const base = await crypto.subtle.importKey("raw", pwBytes, "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, base,
      { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  }

  async function decrypt(buf, pwBytes) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== "JGAP" || (u8[4] !== 1 && u8[4] !== 2)) throw new Error("자기앞엽서 파일이 아니에요");
    const iterations = dv.getInt32(5);
    if (u8[4] === 1) {
      // 예전 형식: 머리 + salt + iv(12) + GCM 암호문 하나
      const key1 = await deriveKey(pwBytes, u8.slice(9, 25), iterations);
      return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u8.slice(25, 37), tagLength: 128 }, key1, u8.subarray(37)));
    }
    const salt = u8.slice(9, 25);
    const prefix = u8.slice(25, 33);
    const header = u8.slice(0, 33);
    const key = await deriveKey(pwBytes, salt, iterations);
    const parts = [];
    let p = 33, index = 0, total = 0, last = false;
    while (!last) {
      if (p + 5 > u8.length) throw new Error("파일이 잘렸어요");
      const flag = u8[p];
      const n = dv.getInt32(p + 1);
      const enc = u8.subarray(p + 5, p + 5 + n);
      p += 5 + n;
      const iv = new Uint8Array(12); iv.set(prefix); new DataView(iv.buffer).setInt32(8, index);
      const aad = new Uint8Array(header.length + 5); aad.set(header);
      new DataView(aad.buffer).setInt32(header.length, index); aad[header.length + 4] = flag;
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad, tagLength: 128 }, key, enc));
      parts.push(plain); total += plain.length; index++;
      last = flag === 1;
    }
    if (p !== u8.length) throw new Error("파일이 손상됐어요");
    const out = new Uint8Array(total);
    let o = 0; for (const x of parts) { out.set(x, o); o += x.length; }
    return out;
  }

  // 비밀번호 바이트: UTF-8 이 기본. 예전 안드로이드 방식(글자마다 아래 8비트)도 한 번 더 시도한다
  function pwVariants(pw) {
    const utf8 = new TextEncoder().encode(pw);
    const low = new Uint8Array([...pw].flatMap((ch) => { const c = ch.charCodeAt(0); return ch.length === 2 ? [ch.charCodeAt(0) & 255, ch.charCodeAt(1) & 255] : [c & 255]; }));
    return [utf8, low].filter((v, i, a) => i === 0 || v.join() !== a[0].join());
  }

  // ---- 3. zip 풀기 (가운데 목차 기준, 압축은 브라우저의 deflate-raw) -----------------------
  async function unzip(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error("묶음이 손상됐어요");
    const count = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const files = new Map();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("묶음이 손상됐어요");
      const method = dv.getUint16(p + 10, true);
      const size = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const raw = u8.subarray(start, start + size);
      let data;
      if (method === 0) data = raw.slice();
      else if (method === 8) data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      else throw new Error("읽을 수 없는 묶음이에요");
      if (name.includes("..") || name.startsWith("/")) continue;
      files.set(name, data);
    }
    return files;
  }

  const MIME = { ttf: "font/ttf", otf: "font/otf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

  $("pw-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const pw = $("pw").value;
    if (!pw || !encrypted) return;
    msg("먼지를 후 불고 상자를 여는 중이에요", true, "owl_1");
    $("pw-owl").src = "img/owl_1.webp";
    let plain = null;
    for (const bytes of pwVariants(pw)) {
      try { plain = await decrypt(encrypted, bytes); break; } catch (_) { /* 다음 방식 */ }
    }
    $("pw").value = "";
    if (!plain) {
      $("pw-owl").src = "img/owl_0.webp";
      msg("비밀번호가 맞지 않아요. 한 번 더 넣어 주세요.");
      $("pw").focus();
      return;
    }
    try {
      const files = await unzip(plain);
      plain = null;
      // 뚜껑 들기 → 엽서 건네기 (앱의 상자 꺼내기와 같은 순서)
      msg("");
      $("pw-owl").src = "img/owl_2.webp"; await sleep(450);
      $("pw-owl").src = "img/owl_3.webp"; await sleep(700);
      show(files);
    } catch (e) { msg(e.message); }
  };

  // ---- 4. 보여 주기·인쇄 -------------------------------------------------------------------
  function show(files) {
    urls.forEach(URL.revokeObjectURL); urls = [];
    const assets = {};
    for (const [name, data] of files) {
      if (name === "index.json" || name.startsWith("pages/")) continue;
      const ext = name.split(".").pop().toLowerCase();
      const u = URL.createObjectURL(new Blob([data], { type: MIME[ext] || "application/octet-stream" }));
      urls.push(u); assets[name] = u;
    }
    const index = JSON.parse(new TextDecoder().decode(files.get("index.json")));
    const nav = $("pages"); nav.textContent = "";
    const groups = { calendar: "우표 달력", book: "기록 책자" };
    let first = null;
    for (const kind of Object.keys(groups)) {
      const list = index.pages.filter((p) => p.kind === kind);
      if (!list.length) continue;
      const h = document.createElement("h3"); h.textContent = groups[kind]; nav.appendChild(h);
      for (const p of list) {
        const a = document.createElement("a");
        a.textContent = p.title;
        a.onclick = () => open(p, a);
        nav.appendChild(a);
        first = first || [p, a];
      }
    }
    function open(p, a) {
      nav.querySelectorAll("a").forEach((x) => x.classList.toggle("on", x === a));
      $("title").textContent = p.title;
      const html = new TextDecoder().decode(files.get(p.file))
        .replace(/https:\/\/jagiap\.local\/([^'")\s]+)/g, (m, path) => assets[path] || "");
      $("frame").srcdoc = html;
    }
    $("step-pw").hidden = true;
    $("step-view").hidden = false;
    if (first) open(first[0], first[1]);
  }

  // 인쇄소 나무늘보: 손잡이를 천천히 돌리다가 → 인쇄 창 → 갓 뽑은 종이를 건넨다
  const sloth = (pose, word) => { $("sloth").src = "img/sloth_" + pose + ".webp"; $("sloth").classList.toggle("cranking", pose === 1); $("press-word").textContent = word || ""; };
  $("print").onclick = async () => {
    const w = $("frame").contentWindow;
    if (!w) return;
    $("print").disabled = true;
    sloth(1, "천천히 찍고 있어요");
    await sleep(900);
    w.focus(); w.print();
    sloth(2, "");
    $("print").disabled = false;
    await sleep(1600);
    sloth(0, "");
  };


  // ---- 받은 엽서 열기 (.jagiap, 앱의 MailFile·SealCodec 과 같은 형식) ---------------------------
  // 머리: "JGML" + 버전(1·2) + 도착 시각(long) + 쓴 날(long, epochDay) + 잠금(1) + 보낸 이(writeUTF) + 내용 길이(int) + 내용
  // 내용: 잠갔으면 CryptoBox 암호문, 아니면 SealCodec.encode 그대로. 모두 이 브라우저 안에서만 푼다.
  const DAY = 86400000;
  let mail = null; // { head, body }

  // 자바 writeUTF (수정 UTF-8): 2바이트 길이 + 1~3바이트 글자
  function readUTF(dv, u8, p) {
    const n = dv.getUint16(p); p += 2;
    const end = p + n; let out = "";
    while (p < end) {
      const a = u8[p++];
      if (a < 0x80) out += String.fromCharCode(a);
      else if ((a & 0xE0) === 0xC0) out += String.fromCharCode(((a & 0x1F) << 6) | (u8[p++] & 0x3F));
      else { const b = u8[p++], c = u8[p++]; out += String.fromCharCode(((a & 0x0F) << 12) | ((b & 0x3F) << 6) | (c & 0x3F)); }
    }
    return [out, end];
  }

  function parseMail(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    if (u8.length < 30 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== "JGML") throw new Error("자기앞엽서 엽서 파일이 아니에요.");
    if (u8[4] < 1 || u8[4] > 2) throw new Error("새 버전 앱에서 만든 엽서예요. 이 페이지를 새로고침해 주세요.");
    const deliverAt = Number(dv.getBigInt64(5)), writtenDay = Number(dv.getBigInt64(13)), sealed = u8[21] !== 0;
    const [from, p] = readUTF(dv, u8, 22);
    const n = dv.getInt32(p);
    if (n < 0 || p + 4 + n > u8.length) throw new Error("엽서 파일이 손상됐어요.");
    const secret = sealed && deliverAt === writtenDay * DAY - 14 * 3600000 - 1;
    return { head: { deliverAt, writtenDay, sealed, from, secret }, body: u8.slice(p + 4, p + 4 + n) };
  }

  // SealCodec.decode
  function parsePayload(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let p = 0;
    const v = u8[p++];
    if (v !== 1 && v !== 2) throw new Error("읽을 수 없는 엽서예요.");
    const ml = dv.getInt32(p); p += 4;
    const memo = new TextDecoder().decode(u8.subarray(p, p + ml)); p += ml;
    const fn = dv.getUint16(p); p += 2;
    const feelings = [];
    for (let i = 0; i < fn; i++) { const [w, q] = readUTF(dv, u8, p); feelings.push(w); p = q; }
    p += 8; // 쓴 날 (머리에도 있다)
    const bytes = () => { const n = dv.getInt32(p); p += 4; if (n < 0) return null; const b = u8.slice(p, p + n); p += n; return b; };
    const photo = bytes();
    const page = v >= 2 ? bytes() : null;
    return { memo, feelings, photo, page };
  }

  const dayText = (epochDay) => {
    const d = new Date(epochDay * DAY);
    const md = (d.getUTCMonth() + 1) + "월 " + d.getUTCDate() + "일";
    return d.getUTCFullYear() === new Date().getFullYear() ? md : d.getUTCFullYear() + "년 " + md;
  };
  const whenText = (ms) => {
    const d = new Date(ms);
    const md = (d.getMonth() + 1) + "월 " + d.getDate() + "일";
    return d.getFullYear() === new Date().getFullYear() ? md : d.getFullYear() + "년 " + md;
  };

  const mailViews = ["mail-pick", "mail-pw", "mail-wait", "mail-read"];
  function mailShow(id) {
    $("step-login").hidden = id !== "mail-pick";
    mailViews.forEach((v) => { $(v).hidden = v !== id; });
  }

  async function takeFile(file) {
    if (!file) return;
    msg("");
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error("엽서 파일치고 너무 커요. 받은 .jagiap 파일이 맞는지 봐 주세요.");
      mail = parseMail(await file.arrayBuffer());
      const h = mail.head;
      const who = h.from ? h.from + "님이 " : "";
      if (!h.secret && h.deliverAt > Date.now()) {
        // 미래 엽서: 도착 날까지는 봉투만 (보낸 사람이 정한 날을 지켜 준다)
        $("mail-wait-title").textContent = whenText(h.deliverAt) + "에 열리는 엽서예요";
        $("mail-wait-note").textContent = who + dayText(h.writtenDay) + "에 쓴 미래 엽서예요. 그날이 오면 이 파일을 다시 열어 주세요.";
        mailShow("mail-wait");
        return;
      }
      if (h.sealed) {
        $("mail-pw-title").textContent = h.secret ? "비밀번호로 여는 비밀 엽서예요" : "비밀번호로 잠긴 엽서예요";
        $("mail-pw-note").textContent = who + dayText(h.writtenDay) + "에 쓴 엽서예요. 함께 받은 비밀번호를 넣어 주세요.";
        mailShow("mail-pw");
        $("mail-pass").focus();
        return;
      }
      await readMail(parsePayload(mail.body));
    } catch (e) { mail = null; mailShow("mail-pick"); msg(e.message); }
  }

  $("mail-file").onchange = (ev) => { takeFile(ev.target.files[0]); ev.target.value = ""; };
  const drop = $("drop");
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => takeFile(e.dataTransfer.files[0]));
  // 창 아무 데나 떨어뜨려도 브라우저가 파일을 열어 버리지 않게
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); if (!$("mail-pick").hidden) takeFile(e.dataTransfer.files[0]); });

  $("mail-pw-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const pw = $("mail-pass").value;
    if (!pw || !mail) return;
    msg("봉투를 여는 중이에요", true, "owl_1");
    let plain = null;
    for (const bytes of pwVariants(pw)) {
      try { plain = await decrypt(mail.body.buffer.slice(mail.body.byteOffset, mail.body.byteOffset + mail.body.byteLength), bytes); break; } catch (_) { /* 다음 방식 */ }
    }
    $("mail-pass").value = "";
    if (!plain) { msg("비밀번호가 맞지 않아요. 한 번 더 넣어 주세요."); $("mail-pass").focus(); return; }
    msg("");
    try {
      const payload = parsePayload(plain);
      $("mail-pw").classList.add("opening");
      await sleep(600);
      $("mail-pw").classList.remove("opening");
      await readMail(payload);
    } catch (e) { msg(e.message); }
  };

  async function readMail(pl) {
    const h = mail.head;
    urls.forEach(URL.revokeObjectURL); urls = [];
    $("pc-from").textContent = "From. " + (h.from || "누군가") + "\n" + dayText(h.writtenDay) + "에 쓴 엽서";
    $("pc-mark").textContent = h.secret ? "비밀\n엽서" : "미래\n엽서";
    const img = (el, bytes) => {
      if (!bytes) { el.hidden = true; el.removeAttribute("src"); return; }
      const u = URL.createObjectURL(new Blob([bytes])); urls.push(u);
      el.src = u; el.hidden = false;
    };
    img($("pc-photo"), pl.photo);
    img($("pc-page"), pl.page);
    $("pc-memo").textContent = pl.memo;
    $("pc-memo").hidden = !pl.memo;
    const feel = $("pc-feel"); feel.textContent = "";
    pl.feelings.forEach((w) => { const s = document.createElement("span"); s.textContent = w; feel.appendChild(s); });
    mailShow("mail-read");
  }

  document.querySelectorAll(".desk-btn.back").forEach((b) => {
    b.onclick = () => { mail = null; urls.forEach(URL.revokeObjectURL); urls = []; msg(""); mailShow("mail-pick"); };
  });

  window.addEventListener("pagehide", () => { urls.forEach(URL.revokeObjectURL); urls = []; encrypted = null; });
})();
