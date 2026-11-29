import { admin } from "./admin";
import { orderflowAlert } from "./orderflow-alert";
import { siteRedirect } from "./site-routing";
import { isLessonAudio, serveLessonAudio } from "./lesson-audio";
import { siteSecurityHeaders } from "./site-security";
import { getRate } from "./rates";
import { webhook, processLineEvent } from "./webhook";
import { setOutgoingStatus } from "./conversations";
import { BUSINESS, STEPS, LESSONS } from "./content";
import { HttpError, json } from "./http";
import type { LineEvent } from "./types";
import { adminIdentity, staffIdentity } from "./auth";
import { authRoute } from "./native-auth";
import { runCron } from "./cron";
import {
  processSync,
  processVip,
  type CrmMessage,
} from "./automation";
import { getTeam, personalize } from "./team";
import { installRichMenu, type MenuInstallMessage } from "./line-rich-menu";
import { processCampaign, type CampaignMessage } from "./campaigns";
import {
  processSupportNotification,
  type SupportNotificationMessage,
} from "./support";
import {
  deskApi,
  processSignal,
  signalMedia,
  type SignalMessage,
} from "./signals";
import { processOrderflowDelivery, type OrderflowAlertMessage } from "./orderflow-subs";
import { liveDeskApi, livePublicApi } from "./live";

const isDeadLetterQueue = (queue: string) => /-dead(?:-|$)/.test(queue);

// Events that ran out of retries. Without a consumer they vanish from the dead-letter queue after
// four days unseen; this logs each one and marks the unsent reply failed in the conversation log.
async function deadLetters(
  batch: MessageBatch<LineEvent | { kind: string; id: string }>,
  env: Env,
): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body;
    const eventId = "webhookEventId" in body ? body.webhookEventId : body.id;
    console.error(
      JSON.stringify({
        event: "queue.dead_letter",
        queue: batch.queue,
        kind: "kind" in body ? body.kind : "line-event",
        eventId,
      }),
    );
    try {
      if ("webhookEventId" in body) await setOutgoingStatus(env, eventId, "failed");
    } finally {
      message.ack();
    }
  }
}

export default {
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await runCron(env);
  },
  async queue(
    batch: MessageBatch<
      | LineEvent
      | CampaignMessage
      | SignalMessage
      | CrmMessage
      | MenuInstallMessage
      | SupportNotificationMessage
      | OrderflowAlertMessage
    >,
    env: Env,
  ): Promise<void> {
    if (isDeadLetterQueue(batch.queue)) return deadLetters(batch, env);
    for (const message of batch.messages) {
      try {
        if ("kind" in message.body && message.body.kind === "line-menu-install")
          await installRichMenu(message.body, env);
        else if ("kind" in message.body && message.body.kind === "crm-sync")
          await processSync(message.body, env);
        else if ("kind" in message.body && message.body.kind === "vip-delivery")
          await processVip(message.body, env);
        else if (
          "kind" in message.body &&
          message.body.kind === "campaign-delivery"
        )
          await processCampaign(message.body, env);
        else if (
          "kind" in message.body &&
          message.body.kind === "signal-delivery"
        )
          await processSignal(message.body, env);
        else if (
          "kind" in message.body &&
          message.body.kind === "support-notification"
        )
          await processSupportNotification(message.body, env);
        else if ("kind" in message.body && message.body.kind === "orderflow-alert-delivery")
          await processOrderflowDelivery(message.body, env);
        else await processLineEvent(message.body as LineEvent, env);
        message.ack();
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "webhook.retry",
            eventId:
              "webhookEventId" in message.body
                ? message.body.webhookEventId
                : message.body.id,
            attempt: message.attempts,
            errorType: error instanceof Error ? error.name : "Unknown",
          }),
        );
        message.retry({ delaySeconds: Math.min(60, 2 ** message.attempts) });
      }
    }
  },
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    try {
      const redirect = siteRedirect(request, env.PUBLIC_BASE_URL);
      if (redirect) return redirect;
      if (url.pathname.startsWith("/auth/"))
        return await authRoute(request, env);
      if (url.pathname === "/health")
        return json({
          status: "ok",
          service: "metabear-line-crm",
          // Fingerprint of the public/ modules this deploy bundled (scripts/shared-modules.mjs).
          sharedModules: (env as { SHARED_MODULES?: string }).SHARED_MODULES ?? null,
        });
      if (url.pathname === "/webhook/line") {
        if (request.method !== "POST")
          return new Response("Method not allowed", {
            status: 405,
            headers: { Allow: "POST" },
          });
        return await webhook(request, env, ctx);
      }
      if (url.pathname === "/content.json" && request.method === "GET")
        return json(
          personalize(
            { business: BUSINESS, steps: STEPS, lessons: LESSONS },
            await getTeam(env.DB),
          ),
        );
      if (url.pathname === "/rates/usdt-twd") {
        if (request.method !== "GET")
          return new Response(null, { status: 405, headers: { Allow: "GET" } });
        return await getRate();
      }
      if (url.pathname.startsWith("/media/signals/"))
        return await signalMedia(request, env);
      // The live-stream position: the owner sets it from the desk; the stream page reads it publicly.
      if (url.pathname === "/api/desk/live" || url.pathname.startsWith("/api/desk/live/"))
        return await liveDeskApi(request, env);
      if (url.pathname.startsWith("/api/desk"))
        return await deskApi(request, env);
      if (url.pathname.startsWith("/api/live/"))
        return await livePublicApi(request, env, ctx);
      // Alerts from the order-flow Worker; authorised by a shared secret, not a staff session.
      if (url.pathname === "/api/internal/orderflow-alert")
        return await orderflowAlert(request, env);
      if (url.pathname.startsWith("/api/")) return await admin(request, env);
      if (!["GET", "HEAD"].includes(request.method))
        throw new HttpError(405, "Method not allowed");
      const target = new URL(request.url);
      const path = decodeURIComponent(target.pathname);
      const adminPage = [
        "/admin",
        "/admin/",
        "/admin.html",
        "/admin/login-setup",
      ].includes(path);
      const deskPage = ["/desk", "/desk/", "/desk.html"].includes(path);
      const privatePage = adminPage || deskPage;
      if (privatePage) {
        if (env.ENVIRONMENT !== "development" || env.AUTH_MODE === "native") {
          try {
            if (deskPage) await staffIdentity(request, env);
            else await adminIdentity(request, env);
          } catch (error) {
            if (
              env.AUTH_MODE === "native" &&
              error instanceof HttpError &&
              error.status === 401
            )
              return new Response(null, {
                status: 302,
                headers: {
                  Location: deskPage ? "/login?next=desk" : "/login",
                  "Cache-Control": "no-store",
                },
              });
            if (
              env.AUTH_MODE === "native" &&
              adminPage &&
              error instanceof HttpError &&
              error.status === 403
            )
              return new Response(null, {
                status: 302,
                headers: { Location: "/desk", "Cache-Control": "no-store" },
              });
            throw error;
          }
        }
        target.pathname =
          path === "/admin/login-setup"
            ? "/login-setup.html"
            : deskPage
              ? "/desk.html"
              : "/admin.html";
      }
      if (["/login", "/login/"].includes(target.pathname))
        target.pathname = "/login.html";
      if (target.pathname === "/") target.pathname = "/index.html";
      if (target.pathname === "/learn" || target.pathname === "/learn/")
        target.pathname = "/guide.html";
      if (["/orderflow", "/orderflow/legacy"].includes(target.pathname)) {
        const canonical = new URL(request.url);
        canonical.pathname = target.pathname + "/";
        return Response.redirect(canonical.toString(), 308);
      }
      if (target.pathname === "/orderflow/")
        target.pathname = "/orderflow/index.html";
      if (target.pathname === "/orderflow/legacy/")
        target.pathname = "/orderflow/legacy/index.html";
      const assetRequest = new Request(target, request);
      const response = isLessonAudio(target.pathname)
        ? await serveLessonAudio(assetRequest, env.ASSETS)
        : await env.ASSETS.fetch(assetRequest);
      const headers = new Headers(response.headers);
      if (privatePage || target.pathname === "/login.html")
        headers.set("Cache-Control", "no-store");
      siteSecurityHeaders(target.pathname, url.origin).forEach((value, key) =>
        headers.set(key, value),
      );
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      if (error instanceof HttpError)
        return json({ error: error.message }, error.status);
      console.error(
        JSON.stringify({
          event: "request.failed",
          path: url.pathname,
          errorType: error instanceof Error ? error.name : "Unknown",
        }),
      );
      return json({ error: "服務暫時無法完成操作，請稍後重試" }, 500);
    }
  },
} satisfies ExportedHandler<
  Env,
  | LineEvent
  | CampaignMessage
  | SignalMessage
  | CrmMessage
  | MenuInstallMessage
  | SupportNotificationMessage
>;
