import {
  LESSONS,
  STEPS,
  command,
  guide,
  guidePage,
  isLesson,
  lessonGuide,
  lessonPage,
  navigation,
  menu,
  moreMenu,
  futuresMenu,
  marketMenu,
  reply,
} from "./content";
import { audit, ensureCustomer, now } from "./db";
import {
  directRoute,
  fallbackRoute,
  finalizeRoute,
  isAdvanceCommand,
  isMenuCommand,
  isNextPageCommand,
  isPagedTopic,
  isPreviousPageCommand,
  isProgressCommand,
  isReplayCommand,
  isStep,
  isSupportCommand,
  routeQuestion,
  teachingContextIsCurrent,
  type RoutedTeachingContext,
  type TeachingContext,
} from "./assistant";
import type { Account, LineMessage } from "./types";
import { enqueueSync, customerAutomation } from "./automation";
import { getTeam, personalize } from "./team";
import { communityUrl } from "./line-rich-menu";
import { knowledgeCandidates } from "./knowledge";
import { recentConversation } from "./conversations";
import { activeSupportCase, requestSupport, resumeBot } from "./support";
import { isGreeting } from "./greetings";
import { faqMenu, knowledgeActions } from "./faq";
import { setSignalSubscription, userSignalSubs } from "./signals";
import { alertEligibility, getSubscription, setSubscription, type AlertSettings } from "./orderflow-subs";
import { kindNames, marketNames, parseLineKeyword } from "../public/lab/orderflow/notify.js";

const ALERT_TERMS =
  "LINE 關鍵位提醒開放給 MetaBear 會員：綁定 BingX 邀請碼 ZD0CQ0，並且 60 日內累計入金 200 USDT（不含內部轉帳）；已加入 VIP 群的會員可以直接開通。";
const ALERT_STEPS =
  "LINE 關鍵位提醒開放給 MetaBear 會員，還沒有 BingX 帳號也沒關係，完成這四步就能開通：\n1. 用邀請碼 ZD0CQ0 註冊 BingX\n2. 完成 KYC\n3. 60 日內累計入金 200 USDT（不含內部轉帳）\n4. 回覆「UID 你的數字」\n\n每一步都有圖文教學，點「開始註冊」從第一步開始；已經用這個邀請碼註冊過，點「提交 UID」。通過後再傳一次剛才的訂閱文字。";
// The guide for each requirement a member's BingX check is still missing.
const ALERT_GUIDES: Record<string, string> = { referral: "邀請碼教學", kyc: "KYC 教學", deposit: "入金教學" };
function alertSettingsText(s: AlertSettings) {
  const quiet = s.quiet ? s.quiet.replace(/^(\d{2})-(\d{2})$/, "$1:00–$2:00") : "不設定";
  return `幣種：${marketNames(s.markets)}\n事件：${kindNames(s.kinds)}\n每天最多 ${s.daily} 則\n安靜時段（台灣時間）：${quiet}`;
}

// The keyword from /alerts/ subscribes a member; 警報設定 shows it and 退訂警報 removes it.
async function alertCommand(db: D1Database, env: Env, userId: string, text: string, base: string): Promise<LineMessage[] | null> {
  const page = `${base}/alerts/#line`;
  const keyword = parseLineKeyword(text);
  if (keyword && !keyword.ok)
    return [reply(`${keyword.error}\n\n請到 ${page} 重新選擇，再按「透過 LINE 接收通知」。`, [command("警報設定"), command("選單")])];
  if (keyword) {
    const eligible = await alertEligibility(db, userId);
    if (!eligible.ok) {
      const webAlerts = `網頁通知不需要會員，開著網頁就收得到：${base}/alerts/`;
      if (eligible.missing === "uid")
        return [reply(`${ALERT_STEPS}\n\n${webAlerts}`, [command("開始註冊"), command("提交 UID"), command("人工協助"), command("選單")])];
      if (eligible.missing === "rules") {
        const guides = eligible.keys.flatMap((k) => (ALERT_GUIDES[k] ? [command(ALERT_GUIDES[k])] : []));
        return [
          reply(`${ALERT_TERMS}\n\n目前還差：${eligible.reasons.join("；")}。${guides.length ? "點下面的教學完成後，" : "完成後"}回覆「重新查詢」，通過後再傳一次剛才的訂閱文字。\n\n${webAlerts}`, [
            ...guides,
            command("重新查詢"),
            command("人工協助"),
            command("選單"),
          ]),
        ];
      }
      if ((await getTeam(db)).automation_enabled) await enqueueSync(env, userId);
      return [
        reply(`${ALERT_TERMS}\n\n會員資格查詢中或需要更新，已排入重新查詢。稍後回覆「我的進度」確認，通過後再傳一次剛才的訂閱文字。\n\n${webAlerts}`, [
          command("我的進度"),
          command("人工協助"),
          command("選單"),
        ]),
      ];
    }
    await setSubscription(db, userId, keyword.settings);
    await audit(db, userId, "orderflow.subscribe", keyword.settings);
    return [
      reply(
        `已開通 LINE 關鍵位提醒。\n${alertSettingsText(keyword.settings)}\n\n價格到了關鍵位、又出現你選的訂單流事件時才提醒，每則都附這段事件的覆盤。提醒不是買賣訊號。\n\n要修改，到 ${page} 重新選擇後再傳一次；要取消，回覆「退訂警報」。`,
        [command("警報設定"), command("退訂警報"), command("選單")],
      ),
    ];
  }
  if (/^(退訂警報|取消警報)$/.test(text)) {
    const had = await getSubscription(db, userId);
    await setSubscription(db, userId, null);
    if (had) await audit(db, userId, "orderflow.unsubscribe", {});
    return [reply(had ? "已取消 LINE 關鍵位提醒。其他通知與報單設定不受影響。" : "你目前沒有開通 LINE 關鍵位提醒。", [command("警報設定"), command("選單")])];
  }
  if (/^(警報設定|我的警報)$/.test(text)) {
    const sub = await getSubscription(db, userId);
    return [
      reply(
        sub
          ? `目前的 LINE 關鍵位提醒：\n${alertSettingsText(sub)}\n\n要修改，到 ${page} 重新選擇後再傳一次；要取消，回覆「退訂警報」。`
          : `你還沒有開通 LINE 關鍵位提醒。到 ${page} 選擇事件，按「透過 LINE 接收通知」即可。\n\n${ALERT_TERMS}`,
        [command(sub ? "退訂警報" : "開始註冊"), command("選單")],
      ),
    ];
  }
  return null;
}

const MAX_UID_CORRECTIONS = 2;

// A UID inside a message the strict command does not accept ("打錯UID了 正確的是 1234567",
// "UID=1234567"). Only offered back for confirmation, never written directly.
function looseUid(text: string): string | null {
  if (!/UID/i.test(text)) return null;
  const runs = text.replace(/(?<=\d)[ -]+(?=\d)/g, "").match(/\d+/g);
  return runs?.length === 1 && /^\d{7,30}$/.test(runs[0]) ? runs[0] : null;
}

// Members fix their own typo only while nothing has been verified or sent for the old UID, and
// only a few times, so the eligibility check cannot be used to try other people's UIDs.
async function canCorrectUid(db: D1Database, userId: string, account: Account, stage: string) {
  if (stage === "joined" || account.referral_status === "verified" || account.deposit_status === "verified")
    return false;
  const row = await db
    .prepare(
      `SELECT (SELECT count(*) FROM audit_log WHERE line_user_id=?1 AND action='uid.corrected') AS corrections,
        EXISTS(SELECT 1 FROM vip_deliveries WHERE line_user_id=?1 AND status<>'cancelled') AS invited`,
    )
    .bind(userId)
    .first<{ corrections: number; invited: number }>();
  return !row!.invited && row!.corrections < MAX_UID_CORRECTIONS;
}

async function replaceUid(db: D1Database, userId: string, from: string, to: string) {
  const replaced = "EXISTS(SELECT 1 FROM exchange_accounts WHERE line_user_id=?1 AND exchange='bingx' AND uid=?2)";
  await db.batch([
    db
      .prepare(
        "UPDATE exchange_accounts SET uid=?2,referral_status='pending',deposit_status='pending',verified_at=NULL,verification_note='',deposit_note='' WHERE line_user_id=?1 AND exchange='bingx' AND uid=?3 AND referral_status<>'verified' AND deposit_status<>'verified'",
      )
      .bind(userId, to, from),
    db
      .prepare(
        `UPDATE crm_jobs SET status='cancelled',finished_at=?3 WHERE line_user_id=?1 AND uid<>?2 AND status IN ('pending','running') AND ${replaced}`,
      )
      .bind(userId, to, now()),
    db
      .prepare(`DELETE FROM exchange_snapshots WHERE line_user_id=?1 AND uid<>?2 AND ${replaced}`)
      .bind(userId, to),
    db
      .prepare(
        `INSERT INTO audit_log(line_user_id,action,detail) SELECT ?1,'uid.corrected',?3 WHERE ${replaced}`,
      )
      .bind(userId, to, JSON.stringify({ from, to })),
  ]);
}

async function handoff(
  env: Env,
  userId: string,
  eventId: string,
): Promise<LineMessage[]> {
  const { support, created } = await requestSupport(env, userId, eventId);
  const claimed = support.status === "claimed";
  return [
    reply(
      created
        ? "已通知客服有新的協助需求。\n\n請直接在這個聊天室留言，告訴我們：\n1. 想詢問或需要協助的問題\n2. 卡在哪個步驟、畫面上出現什麼提示\n\n若方便，也可以附上截圖，讓客服更快了解情況。客服認領後會接手處理。請勿提供密碼、登入驗證碼或私鑰；截圖請遮住敏感資料。"
        : claimed
          ? `客服${support.owner_name ? `「${support.owner_name}」` : ""}已接手。你可以繼續留言；若想先使用自動教學，請點「繼續使用小幫手」。`
          : "你的人工協助需求仍在等待認領，不必重複申請。請直接在這個聊天室留下想詢問的問題、卡住的步驟或錯誤提示；若已留言，等待客服接手即可。",
      [...(claimed ? [command("繼續使用小幫手")] : []), command("選單")],
    ),
  ];
}

function contextTitle(context: TeachingContext): string {
  if (isStep(context.topic)) return STEPS[context.topic].title;
  if (Object.hasOwn(LESSONS, context.topic)) return context.topic;
  if (context.topic.startsWith("kb:")) return "剛才的常見問題";
  return context.topic;
}

function noContextClarify(): LineMessage[] {
  return [
    reply("你想了解哪個問題？可以直接點選。", [
      command("開始註冊"),
      command("入金教學"),
      command("我的進度"),
      command("常見問題"),
      command("人工協助"),
    ]),
  ];
}

function teachingClarify(context: TeachingContext): LineMessage[] {
  const title = contextTitle(context);
  const page = isStep(context.topic)
    ? `第 ${(context.image_page ?? 0) + 1} 步`
    : isLesson(context.topic)
      ? `第 ${(context.image_page ?? 0) + 1} 頁`
      : "";
  return [
    reply(
      page
        ? `目前是「${title}」${page}。要再看一次、看下一張，或找人工協助嗎？`
        : `目前是「${title}」。要再看一次，或找人工協助嗎？`,
      [
        command("再看一次"),
        command("下一張"),
        command("人工協助"),
        command("選單"),
      ],
    ),
  ];
}

async function saveContext(
  db: D1Database,
  userId: string,
  topic: string,
  format: "text" | "image",
  imagePage: number,
  clarifyStreak: number,
) {
  await db
    .prepare(
      "INSERT INTO teaching_context(line_user_id,topic,format,image_page,clarify_streak,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(line_user_id) DO UPDATE SET topic=excluded.topic,format=excluded.format,image_page=excluded.image_page,clarify_streak=excluded.clarify_streak,updated_at=excluded.updated_at",
    )
    .bind(userId, topic, format, Math.min(imagePage, 100), clarifyStreak, now())
    .run();
}

export async function respondToInboundMedia(
  db: D1Database,
  userId: string,
  env: Env,
  eventId: string,
  messageType: string,
): Promise<LineMessage[]> {
  if (["image", "video"].includes(messageType)) {
    const stored = await db
      .prepare(
        "SELECT topic, format, image_page, updated_at, clarify_streak FROM teaching_context WHERE line_user_id=?",
      )
      .bind(userId)
      .first<TeachingContext>();
    const context = teachingContextIsCurrent(stored) ? stored : null;
    if (
      context &&
      (context.topic === "kyc" || context.topic.startsWith("deposit"))
    ) {
      const title = contextTitle(context);
      return [
        reply(
          `已收到圖片／影片。我不會辨識截圖內容。若你卡在「${title}」，可以再看此步，或改找人工協助。`,
          [command("再看此步"), command("轉人工"), command("選單")],
        ),
      ];
    }
    const support = await requestSupport(env, userId, eventId);
    return [
      reply(
        support.created
          ? "已收到圖片／影片並通知客服查看。附件不會由 Bot 自動核實，也不會因此自動通過入群。"
          : "已收到圖片／影片，現有人工協助案件仍保留。附件不會由 Bot 自動核實，也不會因此自動通過入群。",
        [command("人工協助"), command("選單")],
      ),
    ];
  }
  return [
    reply(
      "目前請用文字或下方按鈕描述你卡住的步驟。貼圖、語音、位置或檔案不會用來判斷教學進度。",
      [command("選單"), command("人工協助")],
    ),
  ];
}

export async function respond(
  db: D1Database,
  userId: string,
  input: string,
  env: Env,
  eventId: string,
  eventTimestamp = Date.now(),
): Promise<LineMessage[]> {
  return personalize(
    await respondBase(db, userId, input, env, eventId, eventTimestamp),
    await getTeam(db),
  );
}
async function respondBase(
  db: D1Database,
  userId: string,
  input: string,
  env: Env,
  eventId: string,
  eventTimestamp: number,
): Promise<LineMessage[]> {
  const customer = await ensureCustomer(db, userId);
  const text = input.trim();
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  if (isMenuCommand(text)) {
    await db
      .prepare("DELETE FROM teaching_context WHERE line_user_id=?")
      .bind(userId)
      .run();
    return [menu()];
  }
  if (text === "更多教學") return [moreMenu()];
  if (text === "合約教學") return [futuresMenu()];
  if (text === "看盤教學") return [marketMenu()];
  if (text === "看盤平台")
    return [
      reply(
        `MetaBear 訂單流平台：BTC 永續的即時足跡、CVD、OI、爆倉與關鍵位事件，手機也能看。\n${base}/lab/orderflow/\n\n看不懂圖上的指標，可以先從學院課程開始。盤面事件只描述發生了什麼，不是買賣訊號。`,
        [command("學院課程"), command("關鍵位提醒"), command("選單")],
      ),
    ];
  if (text === "關鍵位提醒")
    return [
      reply(
        `價格到了關鍵位、又出現你選的訂單流事件時提醒你，每則都附這段事件的覆盤。\n到 ${base}/alerts/ 選擇事件：開著網頁就能收網頁通知，不需要會員；要在 LINE 收到，按頁面上的「透過 LINE 接收通知」。\n\n${ALERT_TERMS}`,
        [command("警報設定"), command("開始註冊"), command("選單")],
      ),
    ];
  if (text === "學院課程")
    return [
      reply(
        `MetaBear 學院：用動畫看懂足跡、CVD、吸收、掃蕩這些訂單流概念，每堂幾分鐘，手機也能看。\n${base}/orderflow/\n\n看完可以到看盤平台對照即時盤面。`,
        [command("看盤平台"), command("合約教學"), command("選單")],
      ),
    ];
  if (text === "聊天社群")
    return [
      reply(`加入 MetaBear 的 LINE 聊天社群：\n${communityUrl}`, [
        command("選單"),
      ]),
    ];
  if (text === "後台")
    return [reply(`管理員後台（需登入）：\n${base}/admin`, [command("選單")])];
  if (text === "繼續使用小幫手") {
    await resumeBot(db, userId);
    return [
      reply("已恢復自動教學；人工協助案件仍會保留。", [
        command("更多教學"),
        command("選單"),
      ]),
    ];
  }
  if (/^(停止通知|退訂|取消訂閱|訂閱通知)$/.test(text)) {
    const consent = text === "訂閱通知" ? 1 : 0;
    await db.batch([
      db
        .prepare(
          "UPDATE customers SET marketing_consent=?, consent_at=?, updated_at=? WHERE line_user_id=?",
        )
        .bind(consent, now(), now(), userId),
      db
        .prepare(
          "INSERT INTO audit_log(line_user_id, action, detail) VALUES (?, ?, ?)",
        )
        .bind(
          userId,
          "consent",
          JSON.stringify({ consent, eventId, version: "2026-09-14" }),
        ),
    ]);
    return [
      reply(
        consent
          ? "已訂閱 MetaBear 教學與活動通知。我們會依你提供的交易偏好與交易量篩選通知；隨時回覆「退訂」即可停止。"
          : "已停止行銷通知。註冊教學與人工客服仍可使用。",
        [command("選單")],
      ),
    ];
  }
  if (text === "通知設定")
    return [
      reply(
        "教學與活動通知、分析師報單、訂單流關鍵位提醒是三套設定，可分開選擇。\n\n行銷通知：回覆「訂閱通知」或「退訂」。\n報單：回覆「報單通知」，自選 BTC、ETH 等品項。已入群且未封鎖才會收到報單。退訂行銷不會取消報單。\n關鍵位提醒：回覆「警報設定」（會員）。",
        [
          command("訂閱通知"),
          command("停止通知"),
          command("報單通知"),
          command("警報設定"),
          command("選單"),
        ],
      ),
    ];
  if (text === "報單通知" || text === "報單訂閱") {
    const categories = await userSignalSubs(db, userId);
    const lines = categories.map(
      (c) => `${c.label}：${c.subscribed ? "已訂閱" : "未訂閱"}`,
    );
    return [
      reply(
        `選擇要接收的分析師報單品項。預設全關，與行銷通知分開。只有已入群且未封鎖才會收到。\n\n${lines.join("\n")}\n\n內容為分析師觀點，非投資建議。`,
        [
          ...categories.map((c) =>
            command(
              c.subscribed ? `退訂 ${c.label}` : `訂閱 ${c.label}`,
              `${c.subscribed ? "退訂報單" : "訂閱報單"} ${c.id}`,
            ),
          ),
          command("選單"),
        ],
      ),
    ];
  }
  const signalSub = /^(訂閱|退訂)報單\s+([A-Z0-9]+)$/.exec(text);
  if (signalSub) {
    const label = await setSignalSubscription(
      db,
      userId,
      signalSub[2],
      signalSub[1] === "訂閱",
    );
    if (!label)
      return [
        reply("找不到這個報單品項。請回覆「報單通知」查看可選項目。", [
          command("報單通知"),
          command("選單"),
        ]),
      ];
    return [
      reply(
        signalSub[1] === "訂閱"
          ? `已訂閱 ${label} 報單。已入群後就會收到這個品項的通知；隨時可再退訂。`
          : `已退訂 ${label} 報單。其他品項與教學通知不受影響。`,
        [command("報單通知"), command("選單")],
      ),
    ];
  }
  const alert = await alertCommand(db, env, userId, text, base);
  if (alert) return alert;
  if (isSupportCommand(text)) {
    return handoff(env, userId, eventId);
  }
  if (text === "交易偏好")
    return [
      reply(
        "你比較想收到哪一類內容？這個選擇會記錄在客服資料中。",
        ["現貨", "合約", "兩者都有", "先學基礎"].map((x) =>
          command(x, `偏好 ${x}`),
        ),
      ),
    ];
  const preferences: Record<string, string> = {
    現貨: "spot",
    合約: "futures",
    兩者都有: "both",
    先學基礎: "learning",
  };
  if (text.startsWith("偏好 ") && preferences[text.slice(3)]) {
    await db
      .prepare(
        "UPDATE customers SET preference=?, updated_at=? WHERE line_user_id=?",
      )
      .bind(preferences[text.slice(3)], now(), userId)
      .run();
    return [
      reply("已更新你的交易偏好。", [command("通知設定"), command("選單")]),
    ];
  }
  if (/^\d{4,30}$/.test(text)) {
    return [
      reply(`要將 BingX UID ${text} 登記到這個 LINE 帳號嗎？確認後才會寫入。`, [
        command("是，登記此 UID", `UID ${text}`),
        command("不是這題"),
        command("選單"),
      ]),
    ];
  }
  // One pattern both recognises and extracts, so every accepted wording yields its digits:
  // "UID 123", "UID：123", "我的UID是123", "我的 BingX UID：123". A question such as "UID 要在哪裡找？"
  // or "UID是什麼" is not a registration.
  const uidCommand = text.match(
    /^(?:我的\s*)?(?:BingX\s*(?:的\s*)?)?UID\s*(?:[:：]\s*(.*)|(?:是\s*)?(\d.*))?$/i,
  );
  const replacement = /^更換 UID (\d{4,30}) (\d{4,30})$/.exec(text);
  const typed = (uidCommand?.[1] ?? uidCommand?.[2] ?? "").trim();
  const exact = replacement?.[2] ?? (/^\d{4,30}$/.test(typed) ? typed : null);
  const uid = exact ?? looseUid(text.normalize("NFKC"));
  if (uidCommand && !uid)
    return [
      reply(
        typed
          ? "UID 請保留原始數字，不要加空格。格式：UID 123456789。請勿填寫 LINE ID 或信箱。"
          : "請把數字和 UID 一起傳，例如：UID 123456789。UID 可以在 BingX 個人資料頁複製。",
      ),
    ];
  if (uid) {
    const existing = await db
      .prepare(
        "SELECT * FROM exchange_accounts WHERE line_user_id=? AND exchange=?",
      )
      .bind(userId, "bingx")
      .first<Account>();
    const changing = existing && existing.uid !== uid ? existing : null;
    if (changing && !(await canCorrectUid(db, userId, changing, customer.stage))) {
      await requestSupport(env, userId, eventId);
      return [
        reply(
          `你目前登記的 UID 是 ${changing.uid}，這筆無法自助更改，已通知客服協助更正。請直接在這裡留下正確的 UID，等客服回覆即可。`,
          [command("我的進度"), command("選單")],
        ),
      ];
    }
    const collision = await db
      .prepare(
        "SELECT line_user_id FROM exchange_accounts WHERE exchange=? AND uid=?",
      )
      .bind("bingx", uid)
      .first<{ line_user_id: string }>();
    if (collision && collision.line_user_id !== userId) {
      await requestSupport(env, userId, eventId);
      return [
        reply("這個 UID 暫時無法登記，已通知客服協助核對。", [
          command("我的進度"),
          command("選單"),
        ]),
      ];
    }
    if (changing && !(replacement?.[1] === changing.uid))
      return [
        reply(
          `你目前登記的 BingX UID 是 ${changing.uid}，要改成 ${uid} 嗎？確認後會用新的 UID 重新查詢資格。`,
          [
            command("是，更換 UID", `更換 UID ${changing.uid} ${uid}`),
            command("人工協助"),
            command("選單"),
          ],
        ),
      ];
    if (!changing && !(exact && uidCommand))
      return [
        reply(`要將 BingX UID ${uid} 登記到這個 LINE 帳號嗎？確認後才會寫入。`, [
          command("是，登記此 UID", `UID ${uid}`),
          command("不是這題"),
          command("選單"),
        ]),
      ];
    try {
      if (changing) await replaceUid(db, userId, changing.uid, uid);
      await db.batch([
        db
          .prepare(
            "INSERT INTO teaching_context(line_user_id,topic,format,updated_at) VALUES (?,'uid','text',?) ON CONFLICT(line_user_id) DO UPDATE SET topic='uid', updated_at=excluded.updated_at, clarify_streak=0",
          )
          .bind(userId, now()),
        db
          .prepare(
            "INSERT INTO exchange_accounts(line_user_id, exchange, uid) VALUES (?, 'bingx', ?) ON CONFLICT(line_user_id, exchange) DO NOTHING",
          )
          .bind(userId, uid),
        db
          .prepare(
            "UPDATE customers SET stage=CASE WHEN stage='joined' THEN stage ELSE 'review' END, guide_step='uid', updated_at=? WHERE line_user_id=?",
          )
          .bind(now(), userId),
      ]);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint"))
        return [
          reply("這個 UID 暫時無法登記，請由小幫手協助核對。", [
            command("人工協助"),
          ]),
        ];
      throw error;
    }
    const automated = (await getTeam(db)).automation_enabled;
    if (automated) await enqueueSync(env, userId, "full");
    return [
      reply(
        `已登記 BingX UID：${uid}\n\n${automated ? "正在查詢邀請關係、KYC 與入金狀態。通過後會自動傳送 VIP 社群連結。" : "推薦關係、KYC 與入金待小幫手核實。"}\n入金條件：60 日內累計入金 200 USDT（不含內部轉帳）。可回覆「我的進度」查看結果。`,
        [command("我的進度"), command("通知設定"), command("人工協助")],
      ),
    ];
  }
  if (isProgressCommand(text)) {
    const account = await db
      .prepare(
        "SELECT uid FROM exchange_accounts WHERE line_user_id=? AND exchange='bingx'",
      )
      .bind(userId)
      .first<{ uid: string }>();
    if (!account)
      return [
        reply(
          "你還沒有提交 BingX UID。請先在個人資料頁複製 UID，再回覆「UID 你的數字」，即可查詢資格。還沒有 BingX 帳號的話，點「開始註冊」。",
          [
            command("開始註冊"),
            command("提交 UID"),
            command("入金教學"),
            command("人工協助"),
            command("選單"),
          ],
        ),
      ];
    if ((await getTeam(db)).automation_enabled) {
      if (text !== "我的進度") await enqueueSync(env, userId);
      const info = await customerAutomation(env, userId);
      const snapshot = info.snapshot;
      const vip = info.deliveries[0];
      const pending = info.jobs.some((job) =>
        ["pending", "running"].includes(String(job.status)),
      );
      const syncFailed = info.jobs.some(
        (job) =>
          job.error &&
          ["pending", "running", "failed"].includes(String(job.status)),
      );
      const detail = !snapshot
        ? syncFailed
          ? "交易所查詢暫時失敗，系統會重試；你的 UID 已保留，無須重複登記。"
          : "等待交易所查詢"
        : snapshot.stale
          ? "資料更新中，暫待確認"
          : snapshot.qualification === "eligible"
            ? "邀請關係、KYC 與入金已通過"
            : snapshot.reasons.join("；");
      return [
        reply(
          `登記的 UID：${account.uid}\n${detail}${pending ? "\n已排入查詢，稍後可再查看。" : ""}\nVIP 邀請：${vip?.status === "accepted" ? "LINE 已接受發送（不代表已入群）" : customer.stage === "joined" ? "已確認入群" : "通過後自動安排"}\n\n入金條件：60 日內累計入金 200 USDT（不含內部轉帳）。`,
          [command("重新查詢"), command("人工協助"), command("選單")],
        ),
      ];
    }
    const a = await db
      .prepare("SELECT * FROM exchange_accounts WHERE line_user_id=?")
      .bind(userId)
      .first<Account>();
    const labels: Record<string, string> = {
      pending: "待核實",
      verified: "已核實",
      rejected: "需補正",
    };
    return [
      reply(
        `BingX UID：${a?.uid ?? "尚未提交"}\n推薦關係：${labels[a?.referral_status ?? ""] ?? "尚未提交"}\n入金門檻：${labels[a?.deposit_status ?? ""] ?? "尚未提交"}\n入群：${customer.stage === "joined" ? "已完成" : "待小幫手安排"}\n\n瀏覽教學不代表已通過驗證。`,
        [
          command(STEPS[customer.guide_step].title),
          command("人工協助"),
          command("選單"),
        ],
      ),
    ];
  }
  const claimedSupport = await activeSupportCase(db, userId);
  if (claimedSupport?.status === "claimed" && claimedSupport.bot_paused)
    return [
      reply(
        `客服${claimedSupport.owner_name ? `「${claimedSupport.owner_name}」` : ""}已接手，目前已暫停 Bot 自動回答。你可以繼續留言給客服，或選擇恢復自動教學。`,
        [command("繼續使用小幫手"), command("選單")],
      ),
    ];
  if (text === "不是這題") {
    await db
      .prepare("DELETE FROM teaching_context WHERE line_user_id=?")
      .bind(userId)
      .run();
    return noContextClarify();
  }
  if (isGreeting(text))
    return [
      menu(
        "哈囉！我是 MetaBear 小幫手 👋 今天有什麼想了解的？可以直接問我，或點下面的選項。",
      ),
    ];
  const faq = await faqMenu(db, text);
  if (faq) return faq;
  const stored = await db
    .prepare(
      "SELECT topic, format, image_page, updated_at, clarify_streak FROM teaching_context WHERE line_user_id=?",
    )
    .bind(userId)
    .first<TeachingContext>();
  const context = teachingContextIsCurrent(stored) ? stored : null;
  const previousImage =
    isPreviousPageCommand(text) &&
    context &&
    (isStep(context.topic) || isLesson(context.topic));
  const progressive = isPagedTopic(context?.topic);
  const nextImage =
    (isNextPageCommand(text) || (progressive && isAdvanceCommand(text))) &&
    context &&
    (isStep(context.topic) || isLesson(context.topic));
  const replay =
    isReplayCommand(text) &&
    context &&
    context.topic !== "clarify" &&
    (isStep(context.topic) ||
      Object.hasOwn(LESSONS, context.topic) ||
      context.topic.startsWith("kb:"));
  const routedAt = Date.now();
  let articles: Awaited<ReturnType<typeof knowledgeCandidates>> = [];
  let route: RoutedTeachingContext;
  if ((previousImage || nextImage) && context) {
    route = finalizeRoute(context.topic, "direct", 0);
  } else if (replay && context) {
    route = finalizeRoute(context.topic, "direct", 0);
  } else if (
    isAdvanceCommand(text) ||
    isPreviousPageCommand(text) ||
    isNextPageCommand(text) ||
    isReplayCommand(text)
  ) {
    const fallback = fallbackRoute(text, context);
    route = finalizeRoute(
      fallback.topic,
      fallback.topic === "clarify" ? "clarify" : "context",
      0,
    );
  } else if (directRoute(text)) {
    route = await routeQuestion(text, context, env, [], []);
  } else {
    let history: { role: string; text: string }[] = [];
    [articles, history] = await Promise.all([
      knowledgeCandidates(db, text, context?.topic, 5),
      recentConversation(db, userId, eventId),
    ]);
    route = await routeQuestion(text, context, env, articles, history);
  }
  await db
    .prepare(
      "INSERT OR IGNORE INTO route_events(event_id,method,topic,candidate_count,latency_ms,queue_delay_ms,created_at) VALUES (?,?,?,?,?,?,?)",
    )
    .bind(
      eventId,
      route.method,
      route.topic,
      route.candidateCount,
      Date.now() - routedAt,
      Math.max(0, routedAt - eventTimestamp),
      Date.now(),
    )
    .run();
  if (route.topic.startsWith("kb:")) {
    let article = articles.find((a) => "kb:" + a.id === route.topic);
    if (!article) {
      const id = route.topic.slice(3);
      article =
        (await db
          .prepare(
            "SELECT * FROM knowledge_articles WHERE id=? AND status='published'",
          )
          .bind(id)
          .first<(typeof articles)[number]>()) ?? undefined;
    }
    if (article) {
      let marked = false;
      if (article.requires_support) {
        const support = await requestSupport(env, userId, eventId);
        marked = support.created;
      }
      await saveContext(db, userId, route.topic, "text", 0, 0);
      await db
        .prepare(
          "INSERT INTO audit_log(line_user_id,action,detail) VALUES (?,'knowledge.answer',?)",
        )
        .bind(
          userId,
          JSON.stringify({
            eventId,
            articleId: article.id,
            revision: article.revision,
          }),
        )
        .run();
      return [
        reply(
          article.answer +
            (marked
              ? "\n\n這項問題需要人工核實，已通知客服並加入需協助名單。"
              : ""),
          knowledgeActions(article),
        ),
        navigation(knowledgeActions(article)),
      ];
    }
    return noContextClarify();
  }
  const explicitPage = text.match(/^圖片教學 (.+) (\d+)$/);
  const requestedPage = previousImage
    ? (context?.image_page ?? 0) - 1
    : nextImage
      ? (context?.image_page ?? 0) + 1
      : replay
        ? (context?.image_page ?? 0)
        : explicitPage
          ? Number(explicitPage[2])
          : 0;
  const imagePage = isStep(route.topic)
    ? guidePage(route.topic, requestedPage)
    : isLesson(route.topic)
      ? lessonPage(route.topic, requestedPage)
      : 0;
  if (route.topic === "support") return handoff(env, userId, eventId);
  if (route.topic === "clarify") {
    const teaching =
      context && context.topic !== "clarify" ? context : undefined;
    const streak = (stored?.clarify_streak ?? 0) + 1;
    await saveContext(
      db,
      userId,
      teaching?.topic ?? "clarify",
      teaching?.format ?? "text",
      teaching?.image_page ?? 0,
      streak,
    );
    if (streak >= 2) {
      return [
        reply("還是沒對到你的問題。要改找人工協助，或從選單再選一次嗎？", [
          command("人工協助"),
          command("選單"),
        ]),
      ];
    }
    return teaching ? teachingClarify(teaching) : noContextClarify();
  }
  await saveContext(db, userId, route.topic, route.format, imagePage, 0);
  if (isStep(route.topic)) {
    const stageMap = {
      register: "registering",
      code: "registering",
      kyc: "kyc",
      deposit: "deposit",
      deposit_bitopro: "deposit",
      deposit_card: "deposit",
      uid: "deposit",
    };
    await db
      .prepare(
        "UPDATE customers SET guide_step=?, stage=CASE WHEN stage IN ('review','joined') THEN stage ELSE ? END, updated_at=? WHERE line_user_id=?",
      )
      .bind(route.topic, stageMap[route.topic], now(), userId)
      .run();
    return guide(
      route.topic,
      base,
      env.ENVIRONMENT === "development" &&
        env.LINE_DELIVERY_MODE === "disabled",
      imagePage,
    );
  }
  if (isLesson(route.topic))
    return lessonGuide(
      route.topic,
      base,
      env.ENVIRONMENT === "development" &&
        env.LINE_DELIVERY_MODE === "disabled",
      imagePage,
    );
  return [menu()];
}
