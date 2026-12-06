# 交班手冊：語音記事 PWA

這份手冊寫給接手的 AI 開發工具（例如 Antigravity）或工程師，讀完就能安全地修改與發布。
最後更新：2026-12-06，目前版本 **1.07**。

---

## 1. 這是什麼

一個用說話記帳、記行程、記待辦的手機網頁 App（PWA），使用者用 vivo X100（Android Chrome）安裝到主畫面。

- **只有一位使用者**（擁有者本人），沒有多人帳號。
- **免費是最高原則**：只能用 GitHub Pages、Google Apps Script、Google 試算表／日曆／Tasks，以及 Gemini API 免費額度。**不可**加入需要綁信用卡的服務。
- 介面全部是**繁體中文**，風格是**商務大地色系**（深咖啡 `#2e2621` + 赤陶 `#b5653d`）。

## 2. 架構一覽

```
手機 PWA（GitHub Pages：docs/）
 ├─ 語音：手機內建 Web Speech API（zh-TW）→ 文字
 ├─ 判斷：docs/parser.js 本機規則（不用 AI，瞬間完成）
 │        看不懂的片段 → 使用者按「交給 AI 判斷」→ 手機直連 Gemini（串流）
 ├─ 記帳、訂閱：存在手機 IndexedDB（主資料）→ 自動同步備份到 Google 試算表
 └─ 行程、待辦：經 Apps Script 寫入 Google 日曆（主日曆）／Google Tasks

Google Apps Script 網頁應用程式（backend/Code.js）
 ├─ 以「通關碼」驗證（單一使用者）
 ├─ 試算表：記帳、訂閱、_刪除紀錄（隱藏）
 ├─ 日曆：行程、待辦提醒、訂閱扣款提醒
 └─ Tasks：待辦
```

## 3. 檔案說明

| 檔案 | 內容 |
|---|---|
| `docs/index.html` | 所有畫面：首頁、記帳、訂閱、記事（行事曆／待辦）、設定，以及「記一筆」底部面板、SVG 圖示 |
| `docs/style.css` | 全部樣式。開頭 `:root` 有色彩變數 |
| `docs/app.js` | 主程式（約 1700 行），用 `/* ===== 區塊名 ===== */` 分段，見下表 |
| `docs/parser.js` | 本機規則解析 `localParse(text, ctx)`：中文數字、日期、時間、分類關鍵字 |
| `docs/sw.js` | Service Worker：網路優先，離線用快取 |
| `docs/manifest.webmanifest`、`docs/icons/` | PWA 設定與圖示 |
| `backend/Code.js` | Apps Script 後端，`doPost` → `route_(action)` |
| `backend/appsscript.json` | 時區、OAuth 權限、Tasks 進階服務 |
| `README.md` | 使用說明 + **版本紀錄** |

`docs/app.js` 主要區塊：常數 → 小工具 → 對話框 `ask()` → 分類 → 後端 API `api()` → IndexedDB `DB` → 同步 `syncNow()` → 快取 → 分頁 `showView()` → 錄音／語音 `toggleMic()` → 解析與確認卡片 `submitInput()`、`renderDrafts()` → 直連 Gemini `directParse()` → 首頁 → 待辦 → 行事曆 → 記帳頁 `renderLedger()`、`openSheet()` → 訂閱頁 → 設定頁 → 啟動 `start()`。

後端 actions（`route_`）：`aiConfig, warm, ping, setKey, categories, setCategories, parse, save, sync, expenses, events, todos, completeTodo, deleteTodo, subReminder, deleteEvent`。

## 4. ⚠️ 必守規則（違反會出事）

1. **每次改前端都要升版本**，四個地方一起改：
   - `docs/app.js` 開頭的 `APP_VERSION`（每次 +0.01，例如 1.07 → 1.08）
   - `docs/index.html` 裡所有 `?v=N`（style.css、parser.js、app.js）
   - `docs/sw.js` 的 `CACHE = 'voice-notes-vN'` 和 `SHELL` 裡的 `?v=N`（N 與 index.html 相同，每次 +1）
   - `README.md` 的「版本紀錄」加一行
   沒同步升版，手機會拿到新 HTML 配舊 CSS／JS（曾發生過）。
2. **不可使用瀏覽器原生 `confirm()`／`prompt()`／`alert()`**。一律用 `app.js` 的 `ask({ title, message, ok, danger, icon, input })`（回傳 Promise）。
3. **機密不可進 Git**：通關碼、Gemini 金鑰只存在 Apps Script「指令碼屬性」與使用者手機的 localStorage。`.clasp.json`、`.clasprc.json` 已在 `.gitignore`。不要在程式、README 或 commit 寫入任何金鑰、通關碼或部署網址。
4. **記帳不可寫進 Google 日曆**，只有行程會。行程寫入使用者的**主日曆**，不要另建日曆。
5. **免費**：不要加入付費 API；Gemini 只用免費額度（見第 7 節）。
6. **不要使用卡通角色等有版權的圖像**。
7. 使用者不需要：每日摘要信、電子發票整合。

## 5. 本機開發與測試

```powershell
npx -y http-server docs -p 5173 -c-1
```

打開 http://localhost:5173 。設定頁沒填後端網址時是「試用模式」：記帳存在瀏覽器 IndexedDB，行程／待辦存在 localStorage（`vn.demo.*`），不會碰到使用者的 Google 資料。用手機尺寸（375×812）檢查畫面。

測規則解析可以直接用 Node：

```powershell
node -e "const {localParse}=require('./docs/parser.js'); console.log(JSON.stringify(localParse('午餐牛肉麵一百五', {now:new Date(), cats:{expense:['餐飲','交通','購物','娛樂','居家','醫療','其他'],income:['薪水','獎金','其他收入']}, payments:['現金','信用卡','行動支付']}), null, 1))"
```

測完請清掉測試資料（localhost 的 localStorage 與 IndexedDB `voice-notes`）。

## 6. 發布

**前端**（GitHub Pages 從 `main` 分支的 `docs/` 發布）：

```powershell
git add -A
git commit -m "1.08: 說明這次改了什麼"
git push
```

約 1 分鐘後生效。確認方式：打開線上的 `sw.js`，看 `CACHE` 是否為新版本號。使用者手機要關掉 App 再開才會換新版。

**後端**（需要已登入的 clasp，部署 ID 在本機 `backend/.clasp.json` 旁或用 `clasp deployments` 查）：

```powershell
cd backend
clasp push --force
clasp deployments
clasp deploy -i <既有的部署ID> --description "說明"
```

一定要用 `-i` 更新**既有部署**，網址才不會變；開新部署會讓使用者手機上的設定失效。
注意：`clasp create`／`clasp clone` 會覆蓋 `backend/appsscript.json`，若發生請用 `git checkout -- backend/appsscript.json` 還原。

**如果改了 `appsscript.json` 的 OAuth 權限**：使用者必須在 Apps Script 編輯器手動執行一次 `setup` 並按「允許」，否則後端會回權限錯誤。請在交付時提醒使用者。

## 7. 資料與同步細節

- **記帳欄位**：`id, date, kind(支出/收入), amount, category, payment(現金/信用卡/行動支付), note, source, createdAt, updatedAt`
- **訂閱欄位**：`id, name, amount, cycle(月/年), day, month, category, payment, startDate, active, remindDays, calendarId, updatedAt`
- 訂閱到扣款日自動產生記帳，ID 固定為 `S-<訂閱ID>-<日期>`（避免重複）；刪除過的扣款靠墓碑（tombstone）不再重生。
- **同步**（`sync` action）：手機送出 outbox（新增／修改／刪除），後端以 `updatedAt` 決定誰新（後寫者勝），回傳 `since` 之後的變更。`since = -1` 代表全量（「從試算表還原」）。
- 試算表分頁：`記帳`、`訂閱`、`_刪除紀錄`（隱藏）。表頭會自動補欄位。
- **待辦**存在 Google Tasks，備註裡用 `[time:HH:mm]`、`[cal:<日曆事件ID>]` 標記提醒時間與對應的日曆事件。
- **分類**可在設定頁增刪，存在 Apps Script 屬性 `CATEGORIES`，手機也有一份快取。

**Gemini 免費額度（2026-12 網路資料，未經官方確認）**：一般 Flash 每天約 20 次、每分鐘 5 次；Flash-Lite 每天約 500 次。程式會在 429 時自動換另一個模型，並把用完的模型記在 localStorage `vn.quotaOut` 暫停呼叫。使用者的 Gemini Pro 訂閱不會增加 API 額度。

## 8. 目前狀態與待辦

**1.07 剛上線，以下還沒在使用者手機上實測：**
- 手機內建語音轉文字（Web Speech API）在 X100 上的表現；Android 可能會有系統提示音，App 無法關閉（使用者已知道）。若使用者在意，可建議改用 Google 鍵盤上的麥克風輸入。
- `parser.js` 對各種口語說法的命中率。看不懂的片段會出現「交給 AI 判斷／手動記帳／略過」卡片。**最好的改進方向**：收集使用者實際說的句子，補強 `parser.js` 的關鍵字與規則（`CAT_WORDS`、`EVENT_RE`、`TODO_RE` 等）。
- 直連 Gemini（`directParse`）只用模擬回應測過，沒用真金鑰測。

**已知的小限制：**
- 「三點開會」沒說上下午時，1～6 點當成下午。
- 「週五」對行程指下一個週五；對記帳指已過去的週五。
- 店名含數字（如「五十嵐」）只在後面另有金額時才正確。

**之後的計畫（使用者說第二階段）：** LINE 機器人，共用同一個 Apps Script 後端。

## 9. 和使用者溝通

- 使用者是一般使用者，不是工程師：用白話繁體中文說明，少用術語。
- 每次改完告訴使用者：版本號、改了什麼、哪些已測／哪些沒測、手機要關掉 App 重開。
- 不確定的事要說不確定，不要說「已完成」卻沒驗證。
