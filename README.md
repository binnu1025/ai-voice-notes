# 語音記事

用說的記帳、排行程。說一句話，AI 自動判斷是「記帳」還是「行程」，確認後寫進 Google 試算表和 Google 日曆。

- 前端：PWA 網頁（`docs/`），放在 GitHub Pages，可以加到手機主畫面
- 後端：Google Apps Script（`backend/`），負責呼叫 Gemini、寫入試算表和日曆
- 費用：全部使用免費方案

## 使用範例

| 說的話 | 結果 |
|---|---|
| 午餐牛肉麵 150 | 記帳：支出 150｜餐飲｜現金 |
| 昨天加油刷卡 1200 | 記帳：支出 1200｜交通｜信用卡｜昨天的日期 |
| 下週三下午兩點跟王經理開會 | 行程：下週三 14:00–15:00 |
| 薪水入帳 52000，提醒我週五繳電費 | 一筆收入 + 一個整天行程 |

## 第一次設定

### 1. 申請 Gemini API 金鑰（免費）

1. 到 [Google AI Studio](https://aistudio.google.com/apikey) 建立 API 金鑰
2. **不要綁定帳單**，這樣就不會產生任何費用；超過免費額度只會暫時無法使用

> 免費版送出的內容可能被 Google 用來改善產品，請不要口述卡號、密碼等敏感資料。

### 2. 授權 Apps Script 後端

1. 打開 Apps Script 專案（網址見下方「部署資訊」），或到 [script.google.com](https://script.google.com) 找「語音記事」
2. 上方函式選單選 `setup`，按「執行」
3. 依照畫面授權（會要求試算表、日曆、外部連線權限）。出現「Google 尚未驗證這個應用程式」時，按「進階」→「前往（不安全）」，這是你自己的程式
4. 下方「執行記錄」會顯示 **通關碼** 和記帳試算表的連結

### 3. 設定 App

1. 手機用 Chrome 打開 App 網址
2. 到「⚙️ 設定」填入後端網址和通關碼，按「儲存並測試連線」
3. 在「Gemini 金鑰」貼上金鑰，按「送出金鑰」
4. Chrome 選單 →「加到主畫面」，之後就像一般 App 一樣使用

## 部署資訊

- App 網址：https://binnu1025.github.io/ai-voice-notes/
- Apps Script 專案（只有擁有者能開）：https://script.google.com/d/17yASo5lK0j_i456A52OICKotQQ3oYZHjg1o-vXrJ7xwHbSHMqgK1kUIw/edit
- 後端網址：在 Apps Script 編輯器右上「部署」→「管理部署作業」可以看到 `…/exec` 結尾的網址

## 自行部署

```bash
cd backend
clasp push           # 上傳程式
clasp deploy -i <部署ID>   # 更新現有的 Web App 部署（網址不變）
```

## 安全設計

- GitHub 上沒有任何金鑰。Gemini 金鑰、通關碼都存在 Apps Script 的「指令碼屬性」
- 沒有通關碼無法讀寫你的資料
- App 只能刪除自己建立的行程（備註含「🎤 語音記事建立」），不會動到你原本的行程

## 檔案結構

```
backend/
  Code.js          Apps Script 後端
  appsscript.json  權限與 Web App 設定
docs/              PWA 前端（GitHub Pages）
  index.html  style.css  app.js
  manifest.webmanifest  sw.js  icons/
```

## 版本紀錄

版本號顯示在 App「設定」頁最下方，每次更新加 0.01。

- **1.03**（2026-12-06）所有跳出框（刪除確認、預算設定、還原等）改為 App 自己設計的對話框，不再用瀏覽器預設樣式。
- **1.02**（2026-12-06）後端未授權 Google Tasks 時改顯示白話提示；首頁行程與待辦分開讀取，一個失敗不影響另一個。
- **1.01**（2026-12-06）記帳頁改版：日／週／月／年切換、支出收入卡、每月預算環（剩餘與每天可花）、明細依日分組、分類排行（點分類看明細）、支出走勢長條圖、右下角 ＋ 手動記一筆（分類圖示格）。之前的功能：自帶錄音（震動／輕柔提示音）、記事分頁與待辦（Google Tasks）、手機本地資料自動備份到試算表、固定支出／訂閱自動記帳。
