// Supabase Edge Function: send-morning-digest
//
// The "start your day here" product (item 11). Runs on a schedule (set up
// via pg_cron — the live cron job itself lives in the Supabase database,
// not this repo; see the deploy note at the bottom of this file for the
// weekly variant's own schedule) — no external caller needed day to day,
// though it's still protected by the same shared secret for safety.
//
// Sends every registered user a summary of matters/trends added in roughly
// the last day. If a user has watchlists, matches against those are called
// out first; everyone also gets the day's top new items generally, so this
// is useful even for accounts with no watchlist yet.
//
// WEEKLY VARIANT (medium-effort item 4, ~80% shared infrastructure with the
// daily job per the distribution-strategy review): the SAME function now
// also serves a "forward to your team" weekly cadence, selected by an
// optional `period` field in the POST body (`{"period":"weekly"}`) --
// defaults to "daily" when the body is empty/missing/invalid, so the
// EXISTING daily pg_cron job (which sends no body) keeps working exactly
// as it always has, unmodified. A weekly send widens the lookback window
// to ~8 days, changes the subject/framing to something a recipient would
// actually forward to a colleague, and raises the "also tracked" cap
// (a week has more items worth a mention than a day does). This is a
// separate pg_cron job pointed at the same function URL with that body --
// see the SQL note at the bottom.
//
// Deploy the same way as check-and-send-watchlist-alerts. Reuses the same
// AUTOMATION_SECRET and RESEND_API_KEY secrets — no new secrets needed.
//
// NOTE: this function previously existed only in the Supabase dashboard,
// never checked into the repo -- brought under version control here so
// future changes (like the UTM tagging below) go through the same
// fetch/review/push/redeploy discipline as every other function.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { caseMatches, nameHit, type RadarRec, radarMatches, recordNameHit, type Watchlist } from "./match.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const AUTOMATION_SECRET = Deno.env.get("AUTOMATION_SECRET")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

type Period = "daily" | "weekly";

// Everything that differs between the two cadences, in one place --
// widening the window and reframing the copy is the entire diff between
// "morning digest" and "weekly, forward-to-your-team digest." windowHours
// is the send interval plus one hour: enough slack that a cron firing a
// little late never drops a matter, small enough that matters are not
// repeated in consecutive digests (syncs land ~12:15 and ~22:15 UTC, well
// clear of the 11:00-12:00 UTC overlap).
const PERIOD_CONFIG: Record<Period, {
  windowHours: number;
  campaign: string; // own UTM campaign per cadence, same convention as check-and-send-watchlist-alerts vs. this function -- so the two are told apart in analytics
  headerEyebrow: string;
  headerTitle: string;
  othersLabel: string;
  othersCap: number;
  shareLine: string | null;
  subjectPrefix: string;
  periodNoun: string; // used in the subject line and the "others" section, e.g. "today" / "this week"
}> = {
  daily: {
    windowHours: 25,
    campaign: "morning-digest",
    headerEyebrow: "CREdocket Digest",
    headerTitle: "Your morning briefing",
    othersLabel: "Also tracked today",
    othersCap: 5,
    shareLine: null,
    subjectPrefix: "CREdocket",
    periodNoun: "today",
  },
  weekly: {
    windowHours: 7 * 24 + 1,
    campaign: "weekly-digest",
    headerEyebrow: "CREdocket Weekly Digest",
    headerTitle: "Your weekly briefing",
    othersLabel: "Also tracked this week",
    othersCap: 12,
    shareLine: "Know someone on your team who should see this? Forward this email, or send them straight to the tracker below.",
    subjectPrefix: "CREdocket Weekly",
    periodNoun: "this week",
  },
};

// Per-user cadence preference, set via account.html's "Email digest"
// card (js/digest-prefs.js, sb.auth.updateUser({data:{digest_frequency}})
// on Supabase Auth's own user_metadata -- no separate table). A user who
// has never touched that control has no digest_frequency at all, which
// must resolve to "both" (today's send-everyone-everything behavior) so
// rolling this preference out never silently unsubscribes anyone who
// hasn't made a choice.
function wantsPeriod(user: any, period: Period): boolean {
  const pref = user.user_metadata?.digest_frequency;
  if (pref === "none") return false;
  if (pref === "daily" || pref === "weekly") return pref === period;
  return true; // "both", or unset/legacy
}

async function sendEmail(to: string, subject: string, html: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "CREdocket <no-reply@credocket.com>", reply_to: "admin@credocket.com", to, subject, html })
  });
  return res.ok;
}

// Each case title is now a deep link straight to that matter (same
// litigation.html?case=<id> pattern check-and-send-watchlist-alerts already
// uses) instead of plain text -- previously the ONLY clickable thing in the
// whole email was the generic "Open the tracker" button, so there was no
// way to tell which specific case (if any) actually drove a click.
function caseListHtml(cases: any[], utm: string) {
  if (!cases.length) return `<p style="color:#7c88a8; font-size:13px;">Nothing new to report.</p>`;
  return cases.map((c) => {
    const caseUrl = c.id
      ? `https://credocket.com/litigation.html?case=${encodeURIComponent(c.id)}&${utm}`
      : `https://credocket.com/litigation.html?${utm}`;
    return `
    <div style="padding:14px 0; border-top:1px solid #e2e5eb;">
      <p style="font-size:11px; color:#7c88a8; text-transform:uppercase; letter-spacing:0.06em; margin:0 0 4px;">${c.category || ""}</p>
      <p style="font-weight:600; margin:0 0 6px; font-family:Georgia,serif; font-size:16px;"><a href="${caseUrl}" style="color:inherit; text-decoration:none;">${c.title}</a></p>
      <p style="color:#3d4453; font-size:13.5px; line-height:1.6; margin:0;">${c.summary || ""}</p>
    </div>`;
  }).join("");
}

const RADAR_LABEL: Record<string, string> = {
  bankruptcy: "Chapter 11", lawsuit: "Federal suit", foreclosure: "Foreclosure posting", cmbs: "CMBS loan", nyc: "NYC record", litigation: "Write-up",
};
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const money = (n: number) => n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${n}`;

// Distress Radar records (js/radar-data.json), each linked to its page.
// `flag` marks a record that names something the reader flagged.
function radarListHtml(recs: (RadarRec & { flag?: string | null })[], utm: string) {
  return recs.map((r) => {
    const href = /^https?:/.test(r.url) ? r.url : `https://credocket.com${r.url}${r.url.includes("?") ? "&" : "?"}${utm}`;
    const where = [[r.city, r.state].filter(Boolean).join(", "), r.propertyType, r.date].filter(Boolean).join(" · ");
    return `
    <div style="padding:13px 0; border-top:1px solid #e2e5eb;">
      <p style="margin:0 0 5px;"><span style="display:inline-block; font-size:10px; font-weight:700; letter-spacing:0.05em; text-transform:uppercase; padding:3px 6px; border-radius:3px; background:${r.flag ? "#b3261e" : "#eef1ff"}; color:${r.flag ? "#fff" : "#3355ff"};">${esc(r.flag ? `Flagged: ${r.flag}` : RADAR_LABEL[r.kind] || r.kind)}</span>${r.amount ? `<span style="font-size:12px; color:#3d4453; font-weight:600; margin-left:8px;">${money(r.amount)}</span>` : ""}</p>
      <p style="font-weight:600; margin:0 0 4px; font-family:Georgia,serif; font-size:15.5px;"><a href="${esc(href)}" style="color:#0b0d12; text-decoration:none;">${esc(r.title)}</a></p>
      <p style="color:#7c88a8; font-size:12.5px; line-height:1.5; margin:0;">${esc(where)}${r.detail ? ` · ${esc(String(r.detail).slice(0, 140))}` : ""}</p>
    </div>`;
  }).join("");
}

Deno.serve(async (req) => {
  if (req.headers.get("x-automation-secret") !== AUTOMATION_SECRET) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
  }

  // Defensive: the existing daily pg_cron job sends no body at all (or an
  // empty one) -- req.json() throwing on that is expected, not an error,
  // and must still resolve to the daily cadence exactly as before.
  let period: Period = "daily";
  // dryRun: build every email but send none; returns per-user counts and one
  // sample email (for checking a change before the 12:00 UTC send).
  let dryRun = false;
  try {
    const body = await req.json();
    if (body && body.period === "weekly") period = "weekly";
    if (body && body.dryRun === true) dryRun = true;
  } catch {
    // no body / invalid JSON -- stay on the daily default
  }
  const cfg = PERIOD_CONFIG[period];
  const UTM = `utm_source=credocket&utm_medium=email&utm_campaign=${cfg.campaign}`;

  // "New" means newly ADDED to the tracker (synced_at), not a recent legal
  // event date. Most matters describe events days or months old by the time
  // they are researched and added, so filtering on the event date found
  // nothing on 28 of 30 mornings (measured 2026-09-19 against case_data) and
  // the digest almost never sent, even though 2-5 matters were added daily.
  const since = new Date(Date.now() - cfg.windowHours * 60 * 60 * 1000).toISOString();

  const { data: newCases } = await admin.from("case_data").select("*").gte("synced_at", since).order("synced_at", { ascending: false });
  const todaysCases = newCases || [];

  // Distress Radar records first seen in the same window. "litigation"
  // records are tracker write-ups, already covered by todaysCases.
  let freshRadar: RadarRec[] = [];
  try {
    const r = await fetch(`https://credocket.com/js/radar-data.json?d=${Date.now()}`);
    if (r.ok) {
      const recs = ((await r.json()).records || []) as RadarRec[];
      const since = new Date(Date.now() - cfg.windowHours * 3600 * 1000).toISOString().slice(0, 19) + "Z";
      freshRadar = recs.filter((x) => x.kind !== "litigation" && (x.seen || "") > since)
        .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    }
  } catch (e) {
    console.error("send-morning-digest: radar data unavailable —", (e as Error).message);
  }

  if (!todaysCases.length && !freshRadar.length) {
    return new Response(JSON.stringify({ skipped: "nothing new to send", period }), { headers: { "Content-Type": "application/json" } });
  }

  const { data: watchlists } = await admin.from("watchlists").select("*");
  const { data: entities } = await admin.from("portfolio_entities").select("user_id, entity_name");
  // listUsers() returns 50 accounts per page by default; page through all
  // of them (until 2026-10-06 only the first 50 ever got a digest).
  const allUsers: any[] = [];
  for (let page = 1; page < 50; page++) {
    const { data: usersPage, error: usersErr } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (usersErr || !usersPage?.users?.length) break;
    allUsers.push(...usersPage.users);
    if (usersPage.users.length < 1000) break;
  }
  const users = allUsers.filter((u) => wantsPeriod(u, period));

  let sent = 0, personal = 0;
  const dry: { matches: number; others: number; setUp: boolean }[] = [];
  let sample: { subject: string; html: string } | null = null;
  for (const user of users) {
    const myWatchlists = ((watchlists || []) as Watchlist[]).filter((w) => w.user_id === user.id);
    const myNames = (entities || []).filter((e: any) => e.user_id === user.id).map((e: any) => String(e.entity_name));
    const setUp = myWatchlists.length > 0 || myNames.length > 0;

    const flaggedRadar = myNames.length ? freshRadar.map((r) => ({ ...r, flag: recordNameHit(myNames, r) })).filter((r) => r.flag) : [];
    const flaggedCases = myNames.length ? todaysCases.filter((c) => nameHit(myNames, c.title || "")) : [];
    const radarMine = freshRadar.filter((r) => !flaggedRadar.some((f) => f.id === r.id) && myWatchlists.some((w) => radarMatches(w, r)));
    const casesMine = todaysCases.filter((c) => !flaggedCases.includes(c) && myWatchlists.some((w) => caseMatches(w, c)));
    const mineCount = flaggedRadar.length + flaggedCases.length + radarMine.length + casesMine.length;
    const others = todaysCases.filter((c) => !casesMine.includes(c) && !flaggedCases.includes(c)).slice(0, cfg.othersCap);
    if (!mineCount && !others.length) continue;

    const RADAR_CAP = period === "weekly" ? 30 : 15;
    const section = (label: string, color: string, inner: string) =>
      `<p style="font-weight:700; font-size:12px; letter-spacing:0.06em; text-transform:uppercase; color:${color}; margin:24px 0 4px;">${label}</p>${inner}`;
    const setupCta = setUp ? "" : `
        <div style="margin:22px 0 6px; padding:18px 20px; border-radius:10px; background:#eef1ff;">
          <p style="font-weight:700; margin:0 0 6px; font-size:15px; color:#0b0d12;">Make this email yours</p>
          <p style="font-size:13.5px; line-height:1.6; color:#3d4453; margin:0 0 12px;">Pick the states and property types you cover, and any borrowers, tenants or sponsors you want flagged. Then this email leads with new Chapter 11 filings, lawsuits, foreclosure postings and CMBS reports that match. Takes 20 seconds.</p>
          <a href="https://credocket.com/account.html?${UTM}#alerts" style="background:#3355ff; color:#fff; padding:9px 18px; border-radius:999px; text-decoration:none; font-weight:600; font-size:13.5px;">Set up my alerts</a>
        </div>`;
    const moreRadar = radarMine.length > RADAR_CAP
      ? `<p style="font-size:13px; color:#3d4453; margin:10px 0 0;">Plus ${radarMine.length - RADAR_CAP} more on the <a href="https://credocket.com/distress-radar.html?days=7&${UTM}" style="color:#3355ff;">Distress Radar</a>.</p>` : "";

    const html = `
      <div style="font-family:sans-serif; max-width:580px; margin:0 auto; padding:24px; color:#0b0d12;">
        <p style="font-size:12px; letter-spacing:0.08em; text-transform:uppercase; color:#7c88a8;">${cfg.headerEyebrow}</p>
        <h2 style="font-family:Georgia,serif; margin:8px 0 6px;">${cfg.headerTitle}</h2>
        ${mineCount ? `<p style="font-size:14px; color:#3d4453; margin:0;">${mineCount} new record${mineCount === 1 ? "" : "s"} match${mineCount === 1 ? "es" : ""} your alerts${flaggedRadar.length + flaggedCases.length ? `, including ${flaggedRadar.length + flaggedCases.length} naming something you flagged` : ""}.</p>` : ""}
        ${setupCta}
        ${flaggedRadar.length || flaggedCases.length ? section("Names you flagged", "#b3261e", radarListHtml(flaggedRadar, UTM) + (flaggedCases.length ? caseListHtml(flaggedCases, UTM) : "")) : ""}
        ${casesMine.length ? section("CREdocket write-ups in your alerts", "#b45309", caseListHtml(casesMine, UTM)) : ""}
        ${radarMine.length ? section("New filings and postings in your markets", "#b45309", radarListHtml(radarMine.slice(0, RADAR_CAP), UTM) + moreRadar) : ""}
        ${others.length ? section(cfg.othersLabel, "#3355ff", caseListHtml(others, UTM)) : ""}
        <p style="margin-top:24px;"><a href="https://credocket.com/distress-radar.html?days=7&${UTM}" style="background:#3355ff; color:#fff; padding:10px 20px; border-radius:999px; text-decoration:none; font-weight:600;">Open the radar</a>
          <a href="https://credocket.com/litigation.html?${UTM}" style="color:#3355ff; font-weight:600; margin-left:14px; text-decoration:none;">Open the tracker</a></p>
        ${cfg.shareLine ? `<p style="font-size:13px; color:#3d4453; line-height:1.6; margin-top:20px; padding-top:16px; border-top:1px solid #e2e5eb;">${cfg.shareLine}</p>` : ""}
        <p style="font-size:12px; color:#9aa3b5; line-height:1.6; margin-top:32px;">A listing reflects a public filing, notice or report. It is not a finding that any party did anything wrong or cannot pay its debts. Change your alerts, or how often we email you, at <a href="https://credocket.com/account.html?${UTM}#alerts" style="color:#9aa3b5;">credocket.com/account.html</a>.</p>
      </div>`;

    const subject = mineCount
      ? `${cfg.subjectPrefix}: ${mineCount} new record${mineCount === 1 ? "" : "s"} in your alerts${flaggedRadar.length + flaggedCases.length ? ", including a name you flagged" : ""}`
      : `${cfg.subjectPrefix}: ${todaysCases.length} new matter${todaysCases.length === 1 ? "" : "s"} ${cfg.periodNoun}`;
    if (dryRun) {
      dry.push({ matches: mineCount, others: others.length, setUp });
      if (!sample || (mineCount && !sample.subject.includes("alerts"))) sample = { subject, html };
      continue;
    }
    const ok = await sendEmail(user.email!, subject, html);
    if (ok) { sent++; if (mineCount) personal++; }
    await new Promise((r) => setTimeout(r, 600)); // stay under Resend's rate limit
  }

  if (dryRun) {
    return new Response(JSON.stringify({ dryRun: true, period, wouldEmail: dry.length, users: dry, newCasesCount: todaysCases.length, radarRecords: freshRadar.length, sample }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ usersEmailed: sent, withPersonalMatches: personal, newCasesCount: todaysCases.length, radarRecords: freshRadar.length, period }), {
    headers: { "Content-Type": "application/json" }
  });
});

// ---------------------------------------------------------------------
// DEPLOY NOTE — adding the weekly cadence's own pg_cron job:
//
// The existing daily job (name: "morning-digest", 0 12 * * * UTC) keeps
// firing exactly as before and needs no changes. To add the weekly send
// (this example: Monday 12:00 UTC / 7am Central), run in the Supabase
// SQL editor once this function is redeployed:
//
//   select cron.schedule(
//     'weekly-digest',
//     '0 12 * * 1',
//     $$
//     select net.http_post(
//       url := '<this function's URL, same one morning-digest already uses>',
//       headers := jsonb_build_object(
//         'Content-Type', 'application/json',
//         'x-automation-secret', '<the same AUTOMATION_SECRET value>'
//       ),
//       body := jsonb_build_object('period', 'weekly')
//     );
//     $$
//   );
//
// Find the existing "morning-digest" job's exact url/headers first with
// `select * from cron.job where jobname = 'morning-digest';` and copy its
// url/secret rather than retyping them, to guarantee they match.
// ---------------------------------------------------------------------
