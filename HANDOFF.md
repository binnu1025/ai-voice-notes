# 交班手冊：語音記事 PWA

這份手冊寫給接手的 AI 開發工具（例如 Antigravity）或工程師，讀完就能安全地修改與發布。
最後更新：2026-12-14，目前版本 **1.32**（下一次改前端請升到 **1.33**、`?v=43`、`voice-notes-v43`）。

---

## 1. 這是什麼

一個用說話記帳、記行程、記待辦的手機網頁 App（PWA），使用者用 vivo X100（Android Chrome）安裝到主畫面。

- **只有一位使用者**（擁有者本人），沒有多人帳號。
- **免費是最高原則**：只能用 GitHub Pages、Google Apps Script、Google 試算表／日曆／Tasks，以及 Gemini API 免費額度。**不可**加入需要綁信用卡的服務。
- 介面全部是**繁體中文**，風格是**雙橘貓樂園・日系暖水彩大地色系**（暖木咖 `#433126` + 暖橘 `#c96f3b` + 暖米紙底 `#faf6f0`＋淡雅貓腳印底紋），以擁有者自家兩隻橘貓（橘白貓＋全橘虎斑）為主角，**圖片保持靜止不做晃動動畫**。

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
| `docs/app.js` | 主程式（約 2400 行），用 `/* ===== 區塊名 ===== */` 分段，見下表 |
| `docs/parser.js` | 本機規則解析 `localParse(text, ctx)`：中文數字、日期、時間、分類關鍵字、個人詞典 `learned`、可疑提醒 `suspect` |
| `docs/sw.js` | Service Worker：網路優先（4 秒逾時），離線用快取 |
| `docs/manifest.webmanifest`、`docs/icons/` | PWA 設定（含長按捷徑 `shortcuts`）、雙貓圖示（`cat-app-192/512.png`）與暖水彩貓咪插畫（`cat-*.jpg`） |
| `backend/Code.js` | Apps Script 後端，`doPost` → `route_(action)` |
| `backend/appsscript.json` | 時區、OAuth 權限、Tasks 進階服務 |
| `README.md` | 使用說明 + **版本紀錄** |

`docs/app.js` 主要區塊：常數 → 小工具 → 對話框 `ask()` → 分類 → 後端 API `api()` → IndexedDB `DB` → 同步 `syncNow()` → 快取 → 分頁 `showView()` → 錄音／語音 `toggleMic()` → 解析與確認卡片 `submitInput()`、`renderDrafts()` → 直連 Gemini `directParse()` → 首頁 → 待辦 → 行事曆 → 記帳頁 `renderLedger()`、`openSheet()` → 訂閱頁 → 設定頁 → 啟動 `start()`。

後端 actions（`route_`）：`aiConfig, warm, ping, setKey, categories, setCategories, prefs, setPrefs, parse, save, sync, expenses, events, todos, completeTodo, deleteTodo, updateTodo, subReminder, deleteEvent, updateEvent, uploadReceipt, getReceipt, deleteReceipt`。目前既有部署為 `@16`（含 Google Drive `drive.file` 權限，供收據照片上傳至 `AI語音記事-收據` 資料夾）。

## 4. ⚠️ 必守規則（違反會出事）

1. **每次改前端都要升版本**，四個地方一起改：
   - `docs/app.js` 開頭的 `APP_VERSION`（每次 +0.01，例如 1.32 → 1.33）
   - `docs/index.html` 裡所有 `?v=N`（style.css、parser.js、app.js、manifest.webmanifest）
   - `docs/sw.js` 的 `CACHE = 'voice-notes-vN'` 和 `SHELL` 裡的 `?v=N`（N 與 index.html 相同，每次 +1，下次為 `43`）
   - `README.md` 的「版本紀錄」加一行
   沒同步升版，手機會拿到新 HTML 配舊 CSS／JS（曾發生過）。
2. **不可使用瀏覽器原生 `confirm()`／`prompt()`／`alert()`**。一律用 `app.js` 的 `ask({ title, message, ok, danger, icon, input })`（回傳 Promise）。
3. **機密不可進 Git**：通關碼、Gemini 金鑰只存在 Apps Script「指令碼屬性」與使用者手機的 localStorage。`.clasp.json`、`.clasprc.json` 已在 `.gitignore`。不要在程式、README 或 commit 寫入任何金鑰、通關碼或部署網址。
4. **記帳不可寫進 Google 日曆**，只有行程會。行程寫入使用者的**主日曆**，不要另建日曆。
5. **免費**：不要加入付費 API；Gemini 只用免費額度（見第 7 節）。
6. **不要使用有版權的卡通角色**：已改用擁有者自家兩隻橘貓（橘白貓＋全橘虎斑）的日系暖水彩插畫。
7. **返回手勢（1.15）**：`app.js` 的 `goBack()` 依層級處理系統返回（邊緣滑動／返回鍵），靠 `history.pushState` 保留一個返回點（`armBack()`）。**新增任何跳出面板或子頁面時，要在 `goBack()` 加上對應的關閉步驟**；自訂對話框由 `ask()` 的 `wrap._cancel` 處理，不用另外加。
8. 使用者不需要：每日摘要信、電子發票整合；**App 鎖定不可放大**，且所有貓咪插畫維持**靜止不加晃動動畫**。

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
- 訂閱在**當月就會提前計入本月支出與預算**（產生至當月底，ID 固定為 `S-<訂閱ID>-<日期>`；若在扣款日前修改／暫停／刪除會同步更新或移除未到期扣款；刪除過的靠墓碑不再重生）。
- 試用模式與正式模式的 IndexedDB 已分開儲存（`db_demo` vs `db`），避免試用假資料污染正式試算表。
- **偏好設定與個人學習**：每月預算與預設付款方式存在後端 `USER_PREFS`（`prefs`/`setPrefs`）；本機自動記憶使用者的分類修正（`vn.learned`，最多 200 筆）；設定頁支援調整記帳分類順序。
- **AI 呼叫注意**：前後端皆使用 `gemini-3.8-flash`（精準）／`gemini-3.5-flash-lite`（快速）＋ `gemini-3.6-flash` 自動備援（已停用的 `gemini-1.x/2.0/2.5` 會自動替換），採純 JSON 模式（`responseMimeType: 'application/json'`，**不要加複雜 `responseSchema`**，曾觸發 HTTP 400 `Request contains an invalid argument.`）；thinking 嘗試順序為 `['level', 'none', 'budget']`，遇任何 400 會自動降級重試至無 `thinkingConfig`，遇 404/429/5xx 自動切換備用模型。
- **同步**（`sync` action）：手機送出 outbox（新增／修改／刪除），後端以 `updatedAt` 決定誰新（後寫者勝），回傳 `since` 之後的變更。`since = -1` 代表全量（「從試算表還原」）。
- 試算表分頁：`記帳`、`訂閱`、`貸款借出`、`_刪除紀錄`（隱藏）。表頭會自動補欄位，分頁第一次同步時自動建立。
- **貸款／借出**（collection `loans`，1.17）：**不會進記帳、不算進本月支出**（使用者明確要求，只追蹤進度）。入口**藏在右上角漢堡選單**（使用者不想被旁人隨意看到），記帳頁不放卡片。欄位：`id, kind('loan'|'lend'), name, loanType(車貸/機車貸/信貸/房貸/其他), amount(每月), payDay, total(整筆期數), startMonth(YYYY-MM), myTotal(我負責期數), myPaid(我已付期數), nextDue, repaid, history[{date,amount}], date, note, updatedAt`。分兩層：整筆貸款（total + startMonth 算出何時還清）與「我負責的部分」（myTotal/myPaid，使用者和家人分攤車貸、機車貸）。使用者自己按「已繳這期」才 +1，不自動扣。借出用「收到還款」記每次還多少。1.18：我的部分付完但整筆未清時仍留在清單、標「我的已付完」並顯示整筆還欠（剩餘期數 × 月付）；整筆也清了才進「已結清」。1.19：欄位 `payBy`（試算表「誰在繳」，在「備註」與「更新時間」之間；`getTab_` 會替舊分頁插入這一欄）。1.20：借出依 `name`（trim 後）合併成「人」卡（`lendGroups`/`personCard`），資料仍是一筆一列；依人「收到還款」會從最早一筆開始分攤，每筆 history 加上同一個 `rid`，顯示時依 `rid` 合併成一次還款。1.22：「收到還款」用 `#repaySheet`（`openRepaySheet`），可選日期與指定某一筆（指定那筆先抵，多的再從最早抵）；編輯單筆借出可用 `#ldRpAdd` 補登（按儲存才寫入）。`payBy` 有值＝別人用我的名字借、別人在繳：`myTotal` 視為 0、沒有已繳按鈕，整筆進度依 `startMonth` 與今天自動推算。1.23 起：`payBy` 貸款也能按「已繳這期」，此時 `myPaid` 代表「整筆已繳期數」、`nextDue` 為下次扣款日；`loanCalc` 在 `myPaid>0 或 nextDue 有值` 時以紀錄為準（`tracked`），否則仍依月份推算（相容 1.19 舊資料）。
- **重複待辦**（1.17）：Google Tasks 備註加 `[repeat:day|week|month|year]`；`completeTodo_` 完成時自動新增下一次（月底日會自動夾到該月最後一天）。`parser.js` 認得「每天／每週X／每個月N號／每年」，沒金額時當待辦。
- **待辦**存在 Google Tasks，備註裡用 `[time:HH:mm]`、`[cal:<日曆事件ID>]` 標記提醒時間與對應的日曆事件。
- **分類**可在設定頁增刪，存在 Apps Script 屬性 `CATEGORIES`，手機也有一份快取。

**Gemini 免費額度（2026-12 網路資料，未經官方確認）**：一般 Flash 每天約 20 次、每分鐘 5 次；Flash-Lite 每天約 500 次。程式會在 429 時自動換另一個模型，並把用完的模型記在 localStorage `vn.quotaOut` 暫停呼叫。使用者的 Gemini Pro 訂閱不會增加 API 額度。

## 8. 目前狀態與待辦

**1.24 剛上線**：補齊全套風格 B 暖水彩貓咪插畫——錄音中換成「小偷橘貓湊耳朵偷聽」（預載不留白），且全部分類（餐飲、交通、購物、娛樂、居家、醫療、安麗、薪水、獎金、其他）皆已有半身大特寫水彩貓咪圖。

**1.17～1.23**：重複待辦、貸款與借出（見第 7 節）。後端部署 `@13`。尚未做：用語音新增貸款（目前只能手動填表）。

**1.16**：`checkTimes()` 時間合理性檢查（卡片上的 `it._fix` 提示，存檔前會移除）；`logMiss()` 把看不懂／改用 AI 的句子存在 localStorage `vn.missLog`（最多 100 句），設定頁「看不懂的句子」可複製。**使用者貼來這些句子時，請據此補強 `parser.js` 規則。**

**1.15**：返回手勢（層級版，使用者選的）。只在電腦瀏覽器用 `history.back()` 模擬測過，尚未在 X100 上用真的邊緣滑動測試。

**1.14（前端 commit `e5ff813`、後端部署 `@10`）：**
- 剛修復點擊「交給 AI 判斷」出現 `Request contains an invalid argument.`（HTTP 400）的問題，待使用者在手機實測真 Gemini 金鑰直連。
- 已完成：語音改字與取消、常駐「改字重判／交給 AI 重判」、本機規則多項 Bug 修復與個人分類學習、行程／待辦編輯、記事左右滑切換行事曆與待辦、記帳搜尋／付款小計／可點擊走勢圖／分類排序、鎖定防放大、品牌圖示（LINE Premium、Claude、安麗等）、雙橘貓暖水彩主題（橘貓尖耳、貓掌肉球 `＋` 按鈕、融底靜態貓圖）。

**之後的計畫（使用者說第二階段）：** LINE 機器人，共用同一個 Apps Script 後端；或視需要評估 Android 原生小工具／原子元件外殼。

## 9. 和使用者溝通

- 使用者是一般使用者，不是工程師：用白話繁體中文說明，少用術語。
- 每次改完告訴使用者：版本號、改了什麼、哪些已測／哪些沒測、手機要關掉 App 重開。
- 不確定的事要說不確定，不要說「已完成」卻沒驗證。
