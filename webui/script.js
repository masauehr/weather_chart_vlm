// 天気図VLM解説 デモUI。history/index.json（daily_update.py が毎日追加する）と、手動キュレーションの
// data.json（2026-09-25のサンプル）を日付選択で切り替えて表示する静的ビュー。
let DATA = null;
let readerMode = "general";

const SAMPLE_OPTION = { value: "sample", label: "サンプル (2026-09-25・手動検証)", path: "data.json" };

async function loadIndex() {
  const options = [];
  try {
    const res = await fetch("history/index.json", { cache: "no-cache" });
    if (res.ok) {
      const idx = await res.json();
      idx.dates.forEach((d) => options.push({ value: d, label: `${d}（自動更新）`, path: `history/${d}/data.json` }));
    }
  } catch (e) {
    console.warn("history/index.json が読めません（初回実行前は正常）", e);
  }
  options.push(SAMPLE_OPTION);
  return options;
}

async function main() {
  const options = await loadIndex();
  const select = document.getElementById("date-select");
  select.innerHTML = "";
  options.forEach((opt) => {
    const el = document.createElement("option");
    el.value = opt.value;
    el.textContent = opt.label;
    el.dataset.path = opt.path;
    select.appendChild(el);
  });
  select.addEventListener("change", () => loadEntry(select.selectedOptions[0].dataset.path));

  document.getElementById("btn-general").addEventListener("click", () => setReaderMode("general"));
  document.getElementById("btn-kids").addEventListener("click", () => setReaderMode("kids"));
  document.getElementById("btn-muse").addEventListener("click", () => setReaderMode("muse"));

  await loadEntry(select.selectedOptions[0].dataset.path);
}

async function loadEntry(path) {
  const res = await fetch(path, { cache: "no-cache" });  // Pages のキャッシュ（約10分）で古い内容が出ないようにする
  DATA = await res.json();
  readerMode = "general";
  // muse（ローカルLLM）の判定がある日だけタブを出す。無い日（過去分・サンプル）は隠す
  document.getElementById("btn-muse").hidden = !DATA.muse;
  document.getElementById("btn-general").classList.add("active");
  document.getElementById("btn-kids").classList.remove("active");
  document.getElementById("btn-muse").classList.remove("active");

  // 更新時刻（updated_jst）があれば優先。無い旧データ・サンプルは天気図の対象時刻を表示
  document.getElementById("chart-time").textContent = DATA.updated_jst
    ? `${DATA.updated_jst} 更新`
    : `${DATA.chart_time_jst} 時点`;
  renderBadges();

  renderImageTabs();
  renderExplain();
  renderGuardrail();
}

function setConfidenceBadge(conf) {
  const el = document.getElementById("confidence-badge");
  el.textContent = `確信度 ${conf.toFixed(2)}`;
  el.classList.remove("high", "mid", "low");
  if (conf >= 0.7) el.classList.add("high");
  else if (conf >= 0.6) el.classList.add("mid");
  else el.classList.add("low");
}

// 一度に見られるように、大きな1枚＋小さな4枚（衛星赤外＋レーダー／日本近海／24時間予想／48時間予想）で表示する。
// 過去日のデータには sat_radar が無いので、赤外（ir）で代替する。残りの画像は下の小さなタブから切り替える。
const THUMB_IDS = [["sat_radar", "ir"], ["near"], ["fc_near_ft24"], ["fc_near_ft48"]];

function showImage(img) {
  document.getElementById("chart-image").src = img.src;
  document.getElementById("chart-caption").textContent = img.label;
  document.querySelectorAll("#thumbs button, #image-tabs button").forEach((b) => {
    b.classList.toggle("active", b.dataset.id === img.id);
  });
}

function renderImageTabs() {
  const thumbs = document.getElementById("thumbs");
  const tabs = document.getElementById("image-tabs");
  thumbs.innerHTML = "";
  tabs.innerHTML = "";
  const used = new Set();
  const main = [];
  THUMB_IDS.forEach((cands) => {
    const img = cands.map((id) => DATA.images.find((x) => x.id === id)).find(Boolean);
    if (img) { main.push(img); used.add(img.id); }
  });
  main.forEach((img) => {
    const btn = document.createElement("button");
    btn.dataset.id = img.id;
    btn.title = img.label;
    const pic = document.createElement("img");
    pic.src = img.src;
    pic.alt = img.label;
    const cap = document.createElement("span");
    cap.textContent = img.label;
    btn.append(pic, cap);
    btn.addEventListener("click", () => showImage(img));
    thumbs.appendChild(btn);
  });
  // サムネイルに無い画像（アジア太平洋の図・広域赤外・アジア予想図など）は文字タブで切り替え
  DATA.images.filter((img) => !used.has(img.id)).forEach((img) => {
    const btn = document.createElement("button");
    btn.dataset.id = img.id;
    btn.textContent = img.label;
    btn.addEventListener("click", () => showImage(img));
    tabs.appendChild(btn);
  });
  showImage(main[0] || DATA.images[0]);
}

function setReaderMode(mode) {
  readerMode = mode;
  document.getElementById("btn-general").classList.toggle("active", mode === "general");
  document.getElementById("btn-kids").classList.toggle("active", mode === "kids");
  document.getElementById("btn-muse").classList.toggle("active", mode === "muse");
  renderBadges();
  renderExplain();
  renderGuardrail();
}

// パターン・確信度のバッジ。muse タブでは muse の判定を出し、Claude との違いが一目で分かるようにする
function renderBadges() {
  const m = readerMode === "muse" && DATA.muse ? DATA.muse : null;
  const src = m || DATA;
  document.getElementById("pattern-badge").textContent = src.pattern || "（判定なし）";
  setConfidenceBadge(Number(src.confidence) || 0);
  const note = document.getElementById("muse-note");
  if (m) {
    const same = m.pattern === DATA.pattern ? "Claude と同じ判定" : `Claude の判定は「${DATA.pattern}」`;
    const sec = m.sec ? `・所要 ${Math.round(m.sec)} 秒` : "";
    note.textContent = `ローカルLLM ${m.model}（思考 ${m.think}${sec}）が同じ画像・実況・指示で判定した結果です。${same}。`;
    note.hidden = false;
  } else {
    note.hidden = true;
  }
}

function renderExplain() {
  // muse タブ: こども向けを持たないモデル出力でも落ちないよう、無ければ一般向けに戻す
  const base = readerMode === "muse" && DATA.muse ? DATA.muse : DATA;
  const key = readerMode === "kids" ? "kids" : "general";
  const content = base[key] && base[key].today ? base[key] : base.general;
  document.getElementById("today-text").textContent = content.today;
  document.getElementById("tomorrow-text").textContent = content.tomorrow;

  const evList = document.getElementById("evidence-list");
  evList.innerHTML = "";
  (content.evidence || []).forEach((e) => {
    const li = document.createElement("li");
    li.textContent = e;
    evList.appendChild(li);
  });

  // 気圧の谷の判読結果（等圧線の凹み × 衛星の雲域 × アメダス降水）を根拠欄の末尾に追記
  const cloudLabel = { yes: "雲域と一致", partial: "雲域と一部一致", no: "雲域と不一致" };
  (readerMode === "muse" ? [] : (DATA.troughs || [])).forEach((t) => {
    const li = document.createElement("li");
    li.textContent = `気圧の谷: ${t.location}（${cloudLabel[t.cloud_match] || t.cloud_match}／降水あり: ${t.rain_stations}）`;
    evList.appendChild(li);
  });

  const cpList = document.getElementById("checkpoints-list");
  cpList.innerHTML = "";
  (content.check_points || []).forEach((c) => {
    const li = document.createElement("li");
    li.textContent = c;
    cpList.appendChild(li);
  });

  document.getElementById("caveats-text").textContent = base.caveats || DATA.caveats;
}

function renderGuardrail() {
  const tbody = document.querySelector("#guardrail-table tbody");
  tbody.innerHTML = "";
  const checks = readerMode === "muse" && DATA.muse ? DATA.muse.guardrail_checks : DATA.guardrail_checks;
  checks.forEach((c) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><span class="verdict ${c.verdict}">${c.verdict}</span></td>
      <td>${c.label}</td>
      <td>${c.detail}</td>
    `;
    tbody.appendChild(tr);
  });

  const acc = DATA.accuracy_note;
  document.getElementById("accuracy-note").textContent = acc
    ? `複数事例での検証（${acc.n}件・7パターン）: 正答 ${acc.correct}/${acc.n}。` +
      `${acc.strong.join("・")}は強いが、${acc.weak}`
    : "この日の判定は毎朝自動実行（GitHub Actions）。過去の複数事例での正答率は67%（15事例、README参照）。";

  document.getElementById("source-text").textContent = DATA.source;
}

main();
