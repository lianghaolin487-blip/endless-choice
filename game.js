// ================= 1. 參數與常數設定 =================
const DIRS = ["top", "bottom", "left", "right"];
const DIR_LABELS = { top: "上", bottom: "下", left: "左", right: "右" };
const DIR_ARROWS = { top: "⬆️", bottom: "⬇️", left: "⬅️", right: "➡️" };
const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" };

const urlParams = new URLSearchParams(window.location.search);
const GAME_MODE = urlParams.get("mode") === "quiz" ? "quiz" : "stage1";

// 第一關規則常數（方便日後調整難度）
const STAGE1_CONFIG = {
  normalCount: 20, // 前 20 題一般加速題
  bossCount: 10, // 後 10 題 Boss 戰
  totalCount: 30, // 總題數
  startTimeMs: 4000, // 第 1 題時限 4.0 秒
  endNormalTimeMs: 1500, // 第 20 題時限 1.5 秒
  bossBaseTimeMs: 3000, // Boss 第 1 題基礎時限 3.0 秒
  bossMinTimeMs: 2100, // Boss 最後一題基礎時限 2.1 秒
  bossCloseChance: 0.5, // Boss 每題 50% 機率隨機關閉一個視窗
  bossCloseBonusMs: 1200, // 觸發關窗時額外給 1.2 秒讓玩家按召回
};

// 偵測是否為手機或窄螢幕（自動切換單頁模式，避免手機分頁超時 Bug）
const isMobileMode =
  window.innerWidth <= 768 ||
  /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

// 遊戲執行狀態
let childWindows = {};
let closedDirs = new Set(); // 記錄目前被 Boss 關閉（或手機鎖定）的方位
let currentRoundPayloads = {}; // 記錄本題各視窗應顯示的內容，供召回時立刻同步
let readyCount = 0;

let isPlaying = false;
let isBossTransition = false;
let questionIndex = 0; // 目前第幾題 (1 ~ 30)
let score = 0;
let validAnswers = [];
let lastPromptKey = "";
let currentQuestionText = "";
let currentCorrectAnswerText = "";

let timerInterval = null;
let timeLimit = 4000;
let timeLeft = 4000;
let soundEnabled = true;

// 自定義題庫載入（支援從主畫面進入快問快答）
const DEFAULT_QUIZZES = [
  {
    q: "HTML 中哪個標籤用來引入外部 JavaScript？",
    options: ["<script>", "<link>", "<style>", "<js>"],
  },
  {
    q: "在瀏覽器中永久保存資料的 Web API 是？",
    options: ["localStorage", "sessionTemp", "cookieCache", "windowSave"],
  },
  {
    q: "CSS Grid 中用來定義欄位寬度的屬性是？",
    options: [
      "grid-template-columns",
      "flex-direction",
      "align-content",
      "grid-gap-row",
    ],
  },
  {
    q: "JavaScript 監聽鍵盤按下的事件名稱是？",
    options: ["keydown", "keypush", "keypressdown", "onkeyboard"],
  },
];

function loadQuizzes() {
  try {
    const saved = localStorage.getItem("endless_choice_quizzes");
    return saved ? JSON.parse(saved) : [...DEFAULT_QUIZZES];
  } catch {
    return [...DEFAULT_QUIZZES];
  }
}
const quizBank = loadQuizzes();

// 初始化介面文字
(function initUI() {
  if (GAME_MODE === "quiz") {
    document.getElementById("stage-label").textContent = "快問快答模式";
    document.getElementById("progress-val").textContent = "無盡";
    document.getElementById("modal-title").textContent = "自定義快問快答";
    document.getElementById("modal-desc").innerHTML =
      "從自定義題庫中隨機出題，隨著答對題數增加，作答時間會越來越短！";
    document.getElementById("start-btn").textContent = isMobileMode
      ? "📱 開始快問快答（手機模式）"
      : "🚀 開啟五視窗並開始快問快答";
  } else if (isMobileMode) {
    document.getElementById("start-btn").textContent =
      "📱 開始挑戰第一關（手機觸控版）";
  }

  if (isMobileMode) {
    document.getElementById("mobile-pad").classList.add("active");
    document.getElementById("recall-btn").textContent =
      "🔄 一鍵恢復被關閉的選項";
  }
})();

// ================= 2. Web Audio API 音效系統 =================
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

document.getElementById("sound-toggle").addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  document.getElementById("sound-toggle").textContent = soundEnabled
    ? "🔊 音效：開"
    : "🔇 音效：關";
});

function playTone(freq, type, duration, delay = 0, vol = 0.14) {
  if (!soundEnabled) return;
  if (audioCtx.state === "suspended") audioCtx.resume();
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, audioCtx.currentTime + delay);
  gain.gain.setValueAtTime(vol, audioCtx.currentTime + delay);
  gain.gain.exponentialRampToValueAtTime(
    0.001,
    audioCtx.currentTime + delay + duration,
  );
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(audioCtx.currentTime + delay);
  osc.stop(audioCtx.currentTime + delay + duration);
}

function playCorrectSound() {
  playTone(523.25, "sine", 0.1, 0);
  playTone(659.25, "sine", 0.16, 0.07);
}
function playWrongSound() {
  playTone(220, "sawtooth", 0.22, 0);
  playTone(150, "sawtooth", 0.35, 0.14);
}
function playBossIntroSound() {
  playTone(146.8, "sawtooth", 0.25, 0, 0.18);
  playTone(138.6, "sawtooth", 0.25, 0.22, 0.18);
  playTone(110.0, "sawtooth", 0.55, 0.44, 0.2);
}
function playBossCloseSound() {
  playTone(300, "square", 0.08, 0, 0.16);
  playTone(120, "sawtooth", 0.22, 0.08, 0.18);
}
function playRecallSound() {
  playTone(440, "triangle", 0.08, 0);
  playTone(587.3, "triangle", 0.1, 0.06);
  playTone(880, "triangle", 0.14, 0.12);
}
function playWinSound() {
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
    playTone(f, "triangle", 0.25, i * 0.11),
  );
}

// ================= 3. 五視窗定位、開啟與一鍵召回 =================
function getWindowLayout() {
  const sw = window.screen.availWidth;
  const sh = window.screen.availHeight;
  const sl = window.screen.availLeft || 0;
  const st = window.screen.availTop || 0;
  const cx = sl + Math.floor(sw / 2);
  const cy = st + Math.floor(sh / 2);

  const winW = Math.min(250, Math.floor(sw * 0.22));
  const winH = Math.min(175, Math.floor(sh * 0.22));
  const centerHalfW = 205;
  const centerHalfH = 175;
  const gap = 16;

  return {
    winW,
    winH,
    positions: {
      top: {
        left: cx - Math.floor(winW / 2),
        top: Math.max(st + 8, cy - centerHalfH - winH - gap),
      },
      bottom: {
        left: cx - Math.floor(winW / 2),
        top: Math.min(st + sh - winH - 10, cy + centerHalfH + gap),
      },
      left: {
        left: Math.max(sl + 10, cx - centerHalfW - winW - gap),
        top: cy - Math.floor(winH / 2),
      },
      right: {
        left: Math.min(sl + sw - winW - 10, cx + centerHalfW + gap),
        top: cy - Math.floor(winH / 2),
      },
    },
  };
}

function openSingleWindow(pos) {
  const { winW, winH, positions } = getWindowLayout();
  const { left, top } = positions[pos];
  const features = `width=${winW},height=${winH},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=no`;
  const win = window.open(
    `option.html?pos=${pos}`,
    `endless_choice_${pos}`,
    features,
  );
  if (!win || win.closed || typeof win.closed === "undefined") return null;
  childWindows[pos] = win;
  return win;
}

function openFourSatelliteWindows() {
  closeAllChildren();
  readyCount = 0;
  for (const pos of DIRS) {
    if (!openSingleWindow(pos)) {
      closeAllChildren();
      return false;
    }
  }
  return true;
}

function closeAllChildren() {
  for (const pos of DIRS) {
    if (childWindows[pos] && !childWindows[pos].closed) {
      childWindows[pos].close();
    }
  }
  childWindows = {};
}

function cleanupBeforeLeave() {
  isPlaying = false;
  clearInterval(timerInterval);
  closeAllChildren();
}

window.addEventListener("beforeunload", closeAllChildren);

// 核心功能：一鍵召回所有視窗（重開被關視窗 ＋ 聚焦被遮擋視窗）
function recallAllWindows() {
  if (!isPlaying) return;
  playRecallSound();
  closedDirs.clear();

  const recallBtn = document.getElementById("recall-btn");
  recallBtn.classList.remove("alert-pulse");

  if (isMobileMode) {
    DIRS.forEach((pos) => {
      const btn = document.getElementById(`m-btn-${pos}`);
      btn.classList.remove("closed-by-boss");
      if (currentRoundPayloads[pos]) {
        btn.textContent = formatMobileLabel(pos, currentRoundPayloads[pos]);
      }
    });
    document.getElementById("sub-hint").textContent =
      "✅ 所有選項已恢復！快作答！";
    document.getElementById("sub-hint").classList.remove("boss-alert");
    return;
  }

  let blocked = false;
  for (const pos of DIRS) {
    const win = childWindows[pos];
    if (!win || win.closed) {
      const reopened = openSingleWindow(pos);
      if (!reopened) {
        blocked = true;
      } else {
        // 備援派發當前選項內容
        setTimeout(() => {
          if (
            isPlaying &&
            childWindows[pos] &&
            !childWindows[pos].closed &&
            currentRoundPayloads[pos]
          ) {
            childWindows[pos].postMessage(currentRoundPayloads[pos], "*");
          }
        }, 220);
      }
    } else {
      // 若視窗只是被其他視窗蓋住，直接拉到最上層
      try {
        win.focus();
      } catch {}
      if (currentRoundPayloads[pos]) {
        win.postMessage(currentRoundPayloads[pos], "*");
      }
    }
  }

  if (blocked) {
    document.getElementById("sub-hint").textContent =
      "⚠️ 瀏覽器阻擋了彈窗，請點網址列右側允許彈出式視窗！";
    document.getElementById("sub-hint").classList.add("boss-alert");
  } else {
    document.getElementById("sub-hint").textContent =
      "✅ 四個視窗已全部召回就位！";
    document.getElementById("sub-hint").classList.remove("boss-alert");
  }
}

// ================= 4. 跨視窗訊息與鍵盤監聽 =================
window.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === "OPTION_READY") {
    if (!isPlaying) return;
    if (currentRoundPayloads[data.pos]) {
      // 召回重開的視窗：立刻補發本題選項
      const win = childWindows[data.pos];
      if (win && !win.closed) {
        win.postMessage(currentRoundPayloads[data.pos], "*");
      }
    } else {
      // 開局初始化等待 4 視窗就緒
      readyCount++;
      if (readyCount >= 4) {
        nextRound();
      }
    }
  } else if (data.type === "OPTION_CLICKED") {
    if (isPlaying && !isBossTransition) {
      handlePlayerChoice(data.pos);
    }
  } else if (data.type === "RECALL_REQUEST") {
    recallAllWindows();
  }
});

window.addEventListener("keydown", (e) => {
  if (!isPlaying) return;

  if (e.code === "Space" || e.code === "KeyR") {
    e.preventDefault();
    recallAllWindows();
    return;
  }

  if (isBossTransition) return;
  const keyMap = {
    ArrowUp: "top",
    KeyW: "top",
    ArrowDown: "bottom",
    KeyS: "bottom",
    ArrowLeft: "left",
    KeyA: "left",
    ArrowRight: "right",
    KeyD: "right",
  };
  if (keyMap[e.code]) {
    e.preventDefault();
    handlePlayerChoice(keyMap[e.code]);
  }
});

// ================= 5. 遊戲流程與第一關出題引擎 =================
function startGame() {
  if (GAME_MODE === "quiz" && quizBank.length === 0) {
    alert("自定義題庫目前沒有題目，請先回主畫面新增題目！");
    return;
  }

  currentRoundPayloads = {};
  closedDirs.clear();
  validAnswers = [];
  lastPromptKey = "";
  questionIndex = 0;
  score = 0;
  isBossTransition = false;

  document.body.classList.remove("boss-bg");
  document.getElementById("arena").classList.remove("boss-mode");
  document.getElementById("boss-hud").classList.add("hidden");
  document.getElementById("boss-intro").classList.add("hidden");
  document.getElementById("recall-btn").classList.remove("alert-pulse");

  if (!isMobileMode) {
    const opened = openFourSatelliteWindows();
    if (!opened) {
      document.getElementById("popup-warning").style.display = "block";
      return;
    }
  }

  document.getElementById("popup-warning").style.display = "none";
  document.getElementById("modal-overlay").classList.add("hidden");
  isPlaying = true;
  updateHUD();

  if (isMobileMode) {
    nextRound();
  } else {
    // 備援：避免子視窗已開啟完畢未觸發 4 次 READY
    setTimeout(() => {
      if (isPlaying && questionIndex === 0) {
        nextRound();
      }
    }, 550);
  }
}

function formatMobileLabel(pos, payload) {
  return payload.mode === "logic"
    ? `${DIR_ARROWS[pos]} ${payload.label}`
    : payload.label;
}

function pushOptionsToTargets(payloadMap) {
  currentRoundPayloads = payloadMap;
  for (const pos of DIRS) {
    const payload = payloadMap[pos];
    if (isMobileMode) {
      const btn = document.getElementById(`m-btn-${pos}`);
      btn.classList.remove("correct", "wrong", "reveal");
      if (closedDirs.has(pos)) {
        btn.classList.add("closed-by-boss");
        btn.textContent = "🔒 已被關閉";
      } else {
        btn.classList.remove("closed-by-boss");
        btn.textContent = formatMobileLabel(pos, payload);
      }
    } else {
      const win = childWindows[pos];
      if (win && !win.closed) {
        win.postMessage(payload, "*");
      }
    }
  }
}

// 觸發 Boss 50% 隨機關閉一個開啟中的視窗
function tryBossCloseWindow() {
  if (Math.random() >= STAGE1_CONFIG.bossCloseChance) {
    return null; // 50% 沒觸發
  }

  // 找出目前還開著的視窗
  const openDirs = DIRS.filter((pos) => {
    if (isMobileMode) return !closedDirs.has(pos);
    return childWindows[pos] && !childWindows[pos].closed;
  });

  if (openDirs.length === 0) return null;

  const target = openDirs[Math.floor(Math.random() * openDirs.length)];
  closedDirs.add(target);
  playBossCloseSound();

  if (isMobileMode) {
    const btn = document.getElementById(`m-btn-${target}`);
    btn.classList.add("closed-by-boss");
    btn.textContent = "🔒 已被 Boss 關閉";
  } else {
    if (childWindows[target] && !childWindows[target].closed) {
      childWindows[target].close();
    }
  }

  document.getElementById("recall-btn").classList.add("alert-pulse");
  return target;
}

function generateStage1Round(qNum) {
  const isBoss = qNum > STAGE1_CONFIG.normalCount;

  // 第一關題型隨題數逐步解鎖
  const pool = ["direct"];
  if (qNum >= 6) pool.push("not");
  if (qNum >= 13) pool.push("opposite");

  let d1, type, promptKey;
  do {
    d1 = DIRS[Math.floor(Math.random() * 4)];
    type = pool[Math.floor(Math.random() * pool.length)];
    promptKey = `${type}_${d1}`;
  } while (promptKey === lastPromptKey);
  lastPromptKey = promptKey;

  let text = "";
  let hint = "";
  let valid = [];

  if (type === "direct") {
    text = `向${DIR_LABELS[d1]}`;
    hint = "選出對應方位";
    valid = [d1];
  } else if (type === "not") {
    text = `不是 向${DIR_LABELS[d1]}`;
    hint = "避開該方位（其餘三向皆可）";
    valid = DIRS.filter((d) => d !== d1);
  } else if (type === "opposite") {
    text = `${DIR_LABELS[d1]}方的對面`;
    hint = "選出相反方向的視窗";
    valid = [OPPOSITE[d1]];
  }

  const promptEl = document.getElementById("prompt-text");
  promptEl.className = "prompt-text";
  promptEl.textContent = text;

  validAnswers = valid;
  currentQuestionText = text;
  currentCorrectAnswerText = valid
    .map((d) => `${DIR_LABELS[d]}方`)
    .join(" 或 ");

  const payloadMap = {};
  for (const pos of DIRS) {
    payloadMap[pos] = {
      type: "UPDATE_OPTION",
      mode: "logic",
      pos,
      label: DIR_LABELS[pos],
    };
  }
  pushOptionsToTargets(payloadMap);

  const hintEl = document.getElementById("sub-hint");
  hintEl.classList.remove("boss-alert");

  if (isBoss) {
    const bossRound = qNum - STAGE1_CONFIG.normalCount; // 1 ~ 10
    document.getElementById("round-tag").textContent =
      `😈 BOSS 戰 • 第 ${bossRound} / ${STAGE1_CONFIG.bossCount} 題`;

    // 50% 機率觸發 Boss 關窗干擾
    const closedDir = tryBossCloseWindow();
    if (closedDir) {
      hintEl.textContent = `😈 BOSS 關閉了【${DIR_LABELS[closedDir]}方】視窗！請按召回！`;
      hintEl.classList.add("boss-alert");
    } else {
      hintEl.textContent = hint;
    }

    // Boss 階段時限（若觸發關窗則補償反應時間）
    const base = Math.max(
      STAGE1_CONFIG.bossMinTimeMs,
      STAGE1_CONFIG.bossBaseTimeMs - (bossRound - 1) * 100,
    );
    return closedDir ? base + STAGE1_CONFIG.bossCloseBonusMs : base;
  } else {
    document.getElementById("round-tag").textContent =
      `STAGE 1 • 第 ${qNum} / ${STAGE1_CONFIG.normalCount} 題`;
    hintEl.textContent = hint;

    // 前 20 題：依題號線性加速 (4.0s -> 1.5s)
    const ratio = (qNum - 1) / (STAGE1_CONFIG.normalCount - 1);
    return Math.round(
      STAGE1_CONFIG.startTimeMs -
        ratio * (STAGE1_CONFIG.startTimeMs - STAGE1_CONFIG.endNormalTimeMs),
    );
  }
}

function generateQuizRound(qNum) {
  const item = quizBank[Math.floor(Math.random() * quizBank.length)];
  const correctText = item.options[0];
  const shuffled = [...item.options].sort(() => Math.random() - 0.5);
  let correctDir = "top";

  const payloadMap = {};
  DIRS.forEach((pos, idx) => {
    if (shuffled[idx] === correctText) correctDir = pos;
    payloadMap[pos] = {
      type: "UPDATE_OPTION",
      mode: "quiz",
      pos,
      label: shuffled[idx],
    };
  });
  pushOptionsToTargets(payloadMap);

  const promptEl = document.getElementById("prompt-text");
  promptEl.className = "prompt-text quiz-size";
  promptEl.textContent = item.q;
  document.getElementById("round-tag").textContent =
    `QUICK QUIZ • 第 ${qNum} 題`;
  document.getElementById("sub-hint").textContent = "選出正確答案對應的視窗";

  validAnswers = [correctDir];
  currentQuestionText = item.q;
  currentCorrectAnswerText = `${correctText}（位於：${DIR_LABELS[correctDir]}方）`;

  // 快問快答同樣逐題加速 (6.0s -> 2.2s)
  return Math.max(2200, 6000 - (qNum - 1) * 200);
}

function enterBossPhaseTransition() {
  isBossTransition = true;
  clearInterval(timerInterval);
  playBossIntroSound();

  document.body.classList.add("boss-bg");
  document.getElementById("arena").classList.add("boss-mode");
  document.getElementById("boss-hud").classList.remove("hidden");
  document.getElementById("boss-intro").classList.remove("hidden");
  updateBossHP();

  setTimeout(() => {
    if (!isPlaying) return;
    document.getElementById("boss-intro").classList.add("hidden");
    isBossTransition = false;
    startRoundExecution();
  }, 1900);
}

function nextRound() {
  if (!isPlaying) return;
  clearInterval(timerInterval);
  questionIndex++;
  updateHUD();

  // 第一關第 21 題：先播放 Boss 登場過場再出題
  if (
    GAME_MODE === "stage1" &&
    questionIndex === STAGE1_CONFIG.normalCount + 1
  ) {
    enterBossPhaseTransition();
    return;
  }

  startRoundExecution();
}

function startRoundExecution() {
  if (!isPlaying) return;
  clearInterval(timerInterval);

  timeLimit =
    GAME_MODE === "stage1"
      ? generateStage1Round(questionIndex)
      : generateQuizRound(questionIndex);

  timeLeft = timeLimit;
  const timerBar = document.getElementById("timer-bar");
  const timerSec = document.getElementById("timer-sec");
  timerBar.classList.remove("danger");
  timerBar.style.width = "100%";
  timerSec.textContent = (timeLeft / 1000).toFixed(1) + "s";

  const step = 30;
  timerInterval = setInterval(() => {
    if (!isPlaying || isBossTransition) {
      clearInterval(timerInterval);
      return;
    }

    timeLeft -= step;
    const pct = Math.max(0, (timeLeft / timeLimit) * 100);
    timerBar.style.width = pct + "%";
    timerSec.textContent = Math.max(0, timeLeft / 1000).toFixed(1) + "s";

    if (pct < 30) timerBar.classList.add("danger");

    if (timeLeft <= 0) {
      clearInterval(timerInterval);
      triggerGameOver("⏰ 時間到！反應慢了一步");
    }
  }, step);
}

function sendFeedback(pos, status) {
  if (isMobileMode) {
    const btn = document.getElementById(`m-btn-${pos}`);
    btn.classList.add(status);
    setTimeout(() => btn.classList.remove(status), 450);
  } else if (childWindows[pos] && !childWindows[pos].closed) {
    childWindows[pos].postMessage({ type: "FEEDBACK", status }, "*");
  }
}

function handlePlayerChoice(chosenPos) {
  if (!isPlaying || isBossTransition) return;

  // 若該視窗已被關閉（誤關或被 Boss 關閉），拒絕鍵盤偷按並提醒召回
  const isClosed = isMobileMode
    ? closedDirs.has(chosenPos)
    : !childWindows[chosenPos] || childWindows[chosenPos].closed;

  if (isClosed) {
    playTone(180, "square", 0.1, 0, 0.12);
    const hintEl = document.getElementById("sub-hint");
    hintEl.textContent = `⚠️【${DIR_LABELS[chosenPos]}方】視窗已關閉！請先按「一鍵召回」`;
    hintEl.classList.add("boss-alert");
    document.getElementById("recall-btn").classList.add("alert-pulse");
    return;
  }

  const arena = document.getElementById("arena");

  if (validAnswers.includes(chosenPos)) {
    playCorrectSound();
    score += 100 + Math.round(timeLeft / 20);
    sendFeedback(chosenPos, "correct");

    arena.classList.remove("flash-correct");
    void arena.offsetWidth;
    arena.classList.add("flash-correct");

    if (GAME_MODE === "stage1") {
      const prevBest = Number(localStorage.getItem("ec_stage1_best") || 0);
      if (questionIndex > prevBest) {
        localStorage.setItem("ec_stage1_best", questionIndex);
      }

      if (questionIndex > STAGE1_CONFIG.normalCount) {
        updateBossHP(questionIndex - STAGE1_CONFIG.normalCount);
      }

      // 完成全部 30 題 -> 第一關通關！
      if (questionIndex >= STAGE1_CONFIG.totalCount) {
        triggerStageVictory();
        return;
      }
    }

    nextRound();
  } else {
    sendFeedback(chosenPos, "wrong");
    triggerGameOver(`❌ 選錯了！你選了「${DIR_LABELS[chosenPos]}方」`);
  }
}

function updateBossHP(defeatedBossQs = 0) {
  const hpLeft = Math.max(0, STAGE1_CONFIG.bossCount - defeatedBossQs);
  const pct = (hpLeft / STAGE1_CONFIG.bossCount) * 100;
  document.getElementById("boss-hp-text").textContent =
    `HP ${hpLeft} / ${STAGE1_CONFIG.bossCount}`;
  document.getElementById("boss-hp-fill").style.width = pct + "%";
}

function updateHUD() {
  document.getElementById("score-val").textContent = score;
  if (GAME_MODE === "stage1") {
    document.getElementById("progress-val").textContent =
      `${questionIndex} / ${STAGE1_CONFIG.totalCount}`;
  } else {
    document.getElementById("progress-val").textContent =
      `第 ${questionIndex} 題`;
  }
}

function triggerGameOver(reason) {
  isPlaying = false;
  clearInterval(timerInterval);
  playWrongSound();

  const arena = document.getElementById("arena");
  arena.classList.add("flash-wrong");

  // 公布正確答案使用「琥珀黃色 (reveal)」，與答對的綠色做區分
  for (const rightPos of validAnswers) {
    sendFeedback(rightPos, "reveal");
  }

  setTimeout(() => {
    arena.classList.remove("flash-wrong");
    closeAllChildren();

    const titleEl = document.getElementById("modal-title");
    titleEl.textContent = "挑戰失敗";
    titleEl.className = "lose-title";
    document.getElementById("modal-desc").classList.add("hidden");
    document.getElementById("gameover-detail").classList.remove("hidden");

    document.getElementById("go-reason").textContent = reason;
    document.getElementById("go-question").textContent =
      currentQuestionText || "（無題目紀錄）";
    document.getElementById("go-answer").textContent =
      currentCorrectAnswerText || "（無解答紀錄）";
    document.getElementById("go-progress").textContent =
      GAME_MODE === "stage1"
        ? `${Math.max(0, questionIndex - 1)} / ${STAGE1_CONFIG.totalCount} 題`
        : `答對 ${Math.max(0, questionIndex - 1)} 題`;
    document.getElementById("go-score").textContent = score;

    document.getElementById("start-btn").textContent = "🔄 重新挑戰";
    document.getElementById("modal-overlay").classList.remove("hidden");
  }, 750);
}

function triggerStageVictory() {
  isPlaying = false;
  clearInterval(timerInterval);
  playWinSound();
  localStorage.setItem("ec_stage1_cleared", "true");
  localStorage.setItem("ec_stage1_best", STAGE1_CONFIG.totalCount);

  setTimeout(() => {
    closeAllChildren();

    const titleEl = document.getElementById("modal-title");
    titleEl.textContent = "🏆 第一關通關！";
    titleEl.className = "win-title";
    document.getElementById("modal-desc").classList.remove("hidden");
    document.getElementById("modal-desc").innerHTML =
      `太神啦！你成功撐過了 20 題極限加速，並在視窗干擾中擊敗了關底 Boss！<br><br>` +
      `最終得分：<strong style="color:#4ade80; font-size:1.5rem;">${score}</strong> 分`;
    document.getElementById("gameover-detail").classList.add("hidden");
    document.getElementById("start-btn").textContent = "🔥 再刷一次高分";
    document.getElementById("modal-overlay").classList.remove("hidden");
  }, 600);
}
