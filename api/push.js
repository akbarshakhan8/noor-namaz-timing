const webpush = require("web-push");
const crypto = require("crypto");
const E = process.env, R = Math.PI / 180;
const URL_ = E.KV_REST_API_URL || E.UPSTASH_REDIS_REST_URL;
const TOKEN = E.KV_REST_API_TOKEN || E.UPSTASH_REDIS_REST_TOKEN;
const PK = ["Fajr","Zuhr","Asr","Maghrib","Isha","Tahajjud","Sehri","Iftar"];

// Same calculation as index.html
function off(ms,S){const p={};new Intl.DateTimeFormat("en-US",{timeZone:S.zone,hourCycle:"h23",year:"numeric",month:"numeric",day:"numeric",hour:"numeric",minute:"numeric"}).formatToParts(new Date(ms)).forEach(x=>p[x.type]=x.value);return(Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)-Math.floor(ms/6e4)*6e4)/36e5}
function times(ms,S){const d=ms/864e5+2440587.5-2451545,g=(357.529+.98560028*d)%360*R,q=(280.459+.98564736*d)%360,L=(q+1.915*Math.sin(g)+.02*Math.sin(2*g))*R,e=(23.439-4e-7*d)*R,
RA=Math.atan2(Math.cos(e)*Math.sin(L),Math.cos(L))/R/15,D=Math.asin(Math.sin(e)*Math.sin(L)),Q=q/15;let eq=Q-RA;eq=eq-24*Math.round(eq/24);
const ph=S.lat*R,noon=12+off(ms,S)-S.lng/15-eq,T=a=>Math.acos((Math.sin(a*R)-Math.sin(D)*Math.sin(ph))/(Math.cos(D)*Math.cos(ph)))/R/15,
asr=Math.atan(1/(2+Math.tan(Math.abs(ph-D))))/R;
const sr=noon-T(-.833),ss=noon+T(-.833),cap=(sr+24-ss)/7,t18=T(-18)-T(-.833),gap=isFinite(t18)?Math.min(t18,cap):cap;
return{Fajr:sr-gap,Sunrise:sr,Zuhr:noon+2/60,Asr:noon+T(asr),Maghrib:ss+1/60,Isha:ss+gap,Tahajjud:ss+(sr-gap+24-ss)*2/3,Sehri:sr-gap,Iftar:ss+1/60}}

async function db(...cmd) {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: "Bearer " + TOKEN }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const id = e => crypto.createHash("sha256").update(String(e)).digest("hex");
// Only real browser push services are accepted
const okEndpoint = e => { try { const u = new URL(e); return u.protocol === "https:" && /(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|windows\.com)$/.test(u.hostname); } catch (x) { return false; } };

async function send(key, sub, msg) {
  try { await webpush.sendNotification(sub, JSON.stringify(msg), { TTL: 600, urgency: "high" }); return true; }
  catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await db("HDEL", "subs", key); return false; }
}

async function tick() {
  const all = (await db("HGETALL", "subs")) || [], now = Date.now(), jobs = [];
  for (let i = 0; i < all.length; i += 2) jobs.push((async key => {
    const { sub, p } = JSON.parse(all[i + 1]);
    const local = now + off(now, p) * 36e5, d = new Date(local);
    const hour = d.getUTCHours() + d.getUTCMinutes() / 60;
    const t = times(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12), p);
    for (const k of PK) {
      if (!p.alarms[k]) continue;
      const h = t[k] + ((p.ma && p.ma[k]) || 0) / 60;
      if (!isFinite(h) || (hour - h + 48) % 24 >= 5 / 60) continue;
      const once = "sent:" + key + ":" + k + ":" + d.toISOString().slice(0, 10);
      if (!(await db("SET", once, 1, "NX", "EX", 72000))) continue;
      await send(key, sub, { title: k + " time", body: "It is time for " + k + (p.name ? " in " + p.name : "") + ".", prayer: k });
    }
  })(all[i]).catch(e => console.error(e.message)));
  await Promise.all(jobs);
  return jobs.length;
}

module.exports = async (req, res) => {
  const a = req.query.a, out = (c, j) => res.status(c).json(j);
  try {
    if (!E.VAPID_PUBLIC_KEY || !E.VAPID_PRIVATE_KEY || !URL_ || !TOKEN) return out(503, { key: "", error: "Server is not set up yet" });
    webpush.setVapidDetails("https://noor-namaz-timing.vercel.app", E.VAPID_PUBLIC_KEY, E.VAPID_PRIVATE_KEY);
    if (a === "vapid") return out(200, { key: E.VAPID_PUBLIC_KEY });
    if (a === "tick") {
      if (!E.CRON_SECRET || req.query.secret !== E.CRON_SECRET) return out(401, { error: "Wrong secret" });
      return out(200, { checked: await tick() });
    }
    if (req.method !== "POST") return out(405, { error: "Use POST" });
    const b = req.body || {};
    if (a === "subscribe") {
      const s = b.subscription, p = b.prefs;
      if (!s || !s.keys || !okEndpoint(s.endpoint) || !p || !p.alarms || !isFinite(p.lat) || !isFinite(p.lng)) return out(400, { error: "Bad request" });
      new Intl.DateTimeFormat("en-US", { timeZone: p.zone });
      await db("HSET", "subs", id(s.endpoint), JSON.stringify({ sub: s, p }));
      return out(200, { ok: true });
    }
    const key = id(b.endpoint);
    if (a === "unsubscribe") { await db("HDEL", "subs", key); return out(200, { ok: true }); }
    if (a === "test") {
      const v = await db("HGET", "subs", key);
      if (!v) return out(404, { error: "Not subscribed" });
      const ok = await send(key, JSON.parse(v).sub, { title: "Test notification", body: "Notifications are working." });
      return ok ? out(200, { ok }) : out(502, { error: "Could not send" });
    }
    return out(404, { error: "Unknown action" });
  } catch (e) { console.error(e); return out(500, { error: "Server error" }); }
};
