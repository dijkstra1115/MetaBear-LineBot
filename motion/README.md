# motion/ — 動態影片

學院課程本身在 `public/orderflow/motion/`（網站上即時播放）；這個資料夾放影片製作工具與宣傳片原始專案，依宣傳的產品分成 `academy/`（訂單流學院）與 `flow-arena/`（FLOW ARENA 遊戲）。專案的 `id`／`name`（meta.json、package.json）沿用原本的 `academy-drop` 等。

| 資料夾 | 內容 | 引擎 |
| --- | --- | --- |
| [tools/](tools/) | 輸出與配樂工具：`render.mjs`（逐格截圖 → ffmpeg MP4）、`live-replay.mjs`（實盤紀錄的一筆單＋露臉錄影 → 9:16 社群短片，見 [docs/LIVE-STREAM.md](../docs/LIVE-STREAM.md)）、`audio.mjs` + `synth.mjs`（依 cues 合成配樂）、`export.*`（單課輸出頁） | Playwright + ffmpeg |
| [academy/showreel/](academy/showreel/README.md) | 86 秒學院 Showreel | 學院 Canvas 引擎 |
| [academy/promo/](academy/promo/README.md) | 46 秒學院宣傳片，16:9／9:16 | 學院 Canvas 引擎 |
| [academy/drop/](academy/drop/README.md) | 31 秒學院對拍宣傳片（使用者提供的歌曲），真實課程頁與沙盤錄影，16:9 | HyperFrames |
| [academy/voice/](academy/voice/README.md) | 43 秒學院旁白版：AI 低沉男聲（Gemini TTS）＋合成音效，無配樂，16:9 | HyperFrames |
| [academy/film/](academy/film/README.md) | 27 秒學院品牌旁白片（定稿）：連續 3D 攝影機、重繪且會動的產品介面、低音音效，16:9 60 fps | HyperFrames |
| [flow-arena/](flow-arena/README.md) | FLOW ARENA 宣傳片：launch、gameplay、promo、trailer、surge、flagship 旗艦廣告，與排行榜精彩重播 highlights 系列 | HyperFrames；flagship 用自己的 Canvas + CPU 後製管線 |
| [replays/](replays/) | 策略實戰覆盤片（9:16 旁白，Charon 男聲＋程式合成音效）：`2025-12-09/`（策略實戰 01，製作中，接續步驟見其 BRIEF.md）、`2026-02-06/`（第一部原型） | HyperFrames：Canvas 繪圖＋CSS 3D 攝影機 |
| [platform/showreel/](platform/showreel/BRIEF.md) | 30 秒「實盤覆盤＋盤面旁白＋訂單流軟體」片：同一段行情一鏡到底連開四筆，止盈爆發時拉遠成整面案例牆，收在功能環繞；配樂與音效全部程式合成，16:9 60 fps | HyperFrames：實機逐格錄影 |
| [explainers/ergodicity-kelly/](explainers/ergodicity-kelly/README.md) | 111 秒科普短片「遍歷性悖論與凱利公式」：英文旁白（ElevenLabs Brian）＋中英字幕，檯燈下的賭桌、硬幣與 1,000 疊籌碼（真實比例），9:16 | HyperFrames：Three.js 連續 3D 世界＋程式合成配樂 |
| [explainers/best-days/](explainers/best-days/README.md) | 97.5 秒數據回放片「標普500 漲最多的 20 天」：無旁白、跟 BARRETE 配樂的拍子走，1950–2026 真實日收盤重播，紅色能量柱＋綠色閃電＋跟著鏡頭轉的 3D 公司磚牆，尾段變形成 200 日線與距高點兩張圖，9:16 | HyperFrames：Canvas 2D＋CSS 3D 鏡頭 |
| [explainers/playbook/](explainers/playbook/README.md) | **科普短片爆款手冊**：兩支爆款參考片（觸控螢幕、iPhone 鍵盤）的逐段拆解、鉤子／節奏／視覺規則、新片檢查表，以及量測工具 `scripts/analyze.py`；做新的科普片前先讀 | — |
| out/ | **所有完成的影片**，以及截圖、參考片與暫存（不進 Git）；見下方「成品在哪裡」 | — |
| [audio-library/](audio-library/README.md) | **音樂、音效、人聲素材庫**：歌曲、下載音效、合成音效試做、旁白聲線試聽（只有 README 進 Git） | — |

## 成品在哪裡：`motion/out/`

所有完成的影片都集中在 `motion/out/`，檔名是 `<系列>-<專案>[-版本].mp4`：

| 檔案 | 內容 |
| --- | --- |
| `academy-drop.mp4` | 學院對拍宣傳片，31 秒 1080p60 |
| `academy-film.mp4` | 學院品牌旁白片（定稿），27 秒 1080p60 |
| `academy-voice-preview.mp4` | 學院旁白版，43.5 秒 1080p30（這個專案只渲染過預覽版） |
| `academy-promo-tall-hq.mp4` | 學院宣傳片 9:16 高畫質版，46 秒 |
| `academy-lesson-failed-auction.mp4` | 單課輸出：「掃過前低，收回才算數」（failed-auction），77 秒 1080p60 |
| `explainers-best-days.mp4` | 「標普500 漲最多的 20 天」上傳版，97.5 秒 1080×1920 30fps，12 Mbps（母帶在專案的 `renders/best-days.mp4`） |
| `flow-arena-launch.mp4`、`-gameplay`、`-promo`、`-trailer`、`-trailer-deep`、`-surge`、`-surge-916`、`-flagship-share`、`-highlights`、`-highlights-live` | FLOW ARENA 各版宣傳片（見 [flow-arena/README.md](flow-arena/README.md)） |
| `website/` | 官網案例牆用的影片：6 支 `segment-*`、30 支 `trade-*` 原檔；`website/web/` 是實際上傳到 R2（media.metabear.io）的壓縮版與封面 |
| `social/` | 曾發到社群的影片（使用者自行放入） |
| `drafts/` | 低畫質預覽與試渲染：`academy-drop-preview`、`academy-film-preview`、`academy-film-sample` |
| `ref/` | 參考素材：`aether.mp4`（academy-film 參考的外部品牌片）、`flagship-28-36.jpg`；`ref/viral/` 是科普片的爆款參考片與量測結果（見 [explainers/playbook/](explainers/playbook/README.md)） |
| `stills/`、`surge-work/` | 指定秒數截圖、surge 製作過程截圖與錄影紀錄 |
| `audio/` | `tools/audio.mjs` 的暫存 wav |

規則：

- 工具會直接寫進 `motion/out/`（`tools/render.mjs` → `<id>.mp4`、flagship → `flow-arena-flagship.mp4`）；HyperFrames 專案的 `npm run render` 則寫到專案自己的 `renders/`。定稿後把成品**複製**到 `motion/out/`，依上面的規則命名（例如 `failed-auction.mp4` → `academy-lesson-failed-auction.mp4`）。
- `renders/` 裡和 `motion/out/` 完全相同（大小與雜湊一致）的副本可以刪掉，重新渲染即可再得到；不同的版本先搬進 `out/` 或 `out/drafts/` 再刪。
- 各專案的 `renders/`、`assets/video/` 錄影與 `assets/audio/` 混音只是製作中的檔案，不是成品。

## 聲音素材：`motion/audio-library/`

歌曲、音效與人聲的總目錄與母帶，清單、來源、用在哪些專案與授權見 [audio-library/README.md](audio-library/README.md)。HyperFrames 專案只能讀自己資料夾內的檔案，所以專案用到的聲音仍放在專案的 `assets/audio/`；新專案從素材庫**複製**過去，不要讓專案直接指向素材庫。歌曲與下載音效不進 Git。

## 常用指令（在 repo 根目錄）

```sh
npm run motion:audio -- <lesson-id>     # 課程配樂 → public/orderflow/motion/audio/<id>.m4a
npm run motion:render -- <lesson-id>    # 課程 MP4 → motion/out/<id>.mp4
npm run motion:render -- showreel       # 或 promo、promo-tall
node motion/tools/render.mjs <id> --still 12,20.5   # 指定秒數 PNG → motion/out/stills/
npm run motion:serve                    # 本機輸出頁，可逐格檢查
```

FLOW ARENA 各專案在自己的資料夾內用 `npm run dev`／`check`／`render`（見 [flow-arena/README.md](flow-arena/README.md)）。
