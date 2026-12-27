# 陪你讀書

在 3D 讀書房間裡專注的番茄鐘。女孩會陪你一起寫字、翻書，休息時伸懶腰、喝咖啡。

## 功能

- 番茄鐘與正計時，番茄鐘長度可設定 1 到 180 分鐘
- 統計每日專注時長，可往前翻看每 7 天的紀錄
- 畫面可切換 gemini娘（預設）、真人影片或 3D 動畫，只會下載正在使用的那一種
- 依時間自動切換白天、黃昏、夜晚，也可手動固定（影片以調色模擬）
- 完成時播放鐘聲，並可開啟桌面通知
- 可隱藏介面，只留下房間

快捷鍵：空白鍵開始或暫停，`H` 隱藏或顯示介面。

統計紀錄只存在使用者自己的瀏覽器，不會上傳。

## 在本機開啟

這是純靜態網頁，但瀏覽器不允許直接用檔案路徑載入 3D 模型，所以需要一個本機伺服器。
Windows 雙擊 `start.bat`，或執行 `python serve.py` 後開啟 <http://localhost:5173>。
`serve.py` 和 `start.bat` 只用於本機預覽，放上網站後用不到。

## 發布到 GitHub Pages

1. 到 <https://github.com/new> 建立儲存庫，選 **Public**，不要勾選加入 README、.gitignore 或 License。
2. 在專案資料夾執行（把 `你的帳號` 換成 GitHub 帳號）：

   ```
   git remote add origin https://github.com/你的帳號/study-with-me.git
   git push -u origin main
   ```

3. 到儲存庫的 **Settings → Pages**，Source 選 **Deploy from a branch**，Branch 選 **main** 和 **/(root)**，按 **Save**。
4. 等幾分鐘，網站會出現在 `https://你的帳號.github.io/study-with-me/`。

之後修改內容，提交後再執行一次 `git push` 就會自動更新。

## 更換影片

把新影片放到 `assets/video/`，再修改 `src/video-scene.js` 開頭的 `CLIPS`：檔名、循環的起訖秒數（不寫 `out` 就是完整播放）、看向鏡頭的片段時間，以及是否完整顯示不裁切。

## 修改人物貼圖

髮色、圓領上衣等貼圖由 `tools/make_textures.py` 產生（需要 Python、NumPy、Pillow）。

## 授權

素材來源與使用條件列在 [CREDITS.md](CREDITS.md)。人物模型可免費使用，但**不可收費轉售，也不可標示為 CC0**，轉載時請一併保留該說明。
