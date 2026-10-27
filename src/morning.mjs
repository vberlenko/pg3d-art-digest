#!/usr/bin/env node
// PG3D Art morning Jira digest: what moved in Valeria's tasks since the previous workday -> Slack #art_didgest.
//
//   node src/morning.mjs              # full run (needs JIRA_EMAIL, JIRA_API_TOKEN, SLACK_BOT_TOKEN)
//   node src/morning.mjs --dry-run    # build the message and print it, do not post
//
// Env: JIRA_EMAIL, JIRA_API_TOKEN, SLACK_BOT_TOKEN, optional MORNING_CHANNEL_ID (overrides config.morning.channelId).
// Groups: mentions waiting for her, status changes, newly assigned to her, in-progress tasks idle for staleDays.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeJira } from './jira.mjs';
import { postMessage } from './slack.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry-run');
const DAY = 86400000;
const log = (...a) => console.log(new Date().toISOString(), ...a);

/** Weekday (0 = Sunday) in the given IANA timezone. */
function weekday(date, timezone) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(date);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

/** Plain text of an Atlassian Document Format node; mentions keep their @name. */
function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'mention') return node.attrs?.text || '@';
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(adfText).join(node.type === 'paragraph' ? '' : ' ');
}

function mentions(node, accountId) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'mention' && node.attrs?.id === accountId) return true;
  return (node.content || []).some((n) => mentions(n, accountId));
}

const link = (baseUrl, issue) => `<${baseUrl}/browse/${issue.key}|${issue.key}>`;
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

export function buildMorning(cfg, baseUrl, recent, stale, now) {
  const me = cfg.accountId;
  const monday = weekday(now, cfg.timezone) === 1;
  const since = now.getTime() - (monday ? 3 : 1) * DAY;
  const fresh = (t) => Date.parse(t) >= since;

  const waiting = [], moved = [], assigned = [];
  const byAuthor = new Map(); // status changes per author, to fold bulk edits into one line
  for (const issue of recent) {
    const f = issue.fields;
    const histories = (issue.changelog?.histories || []).filter((h) => fresh(h.created));

    const comments = (f.comment?.comments || []).filter((c) => fresh(c.created) && c.author?.accountId !== me);
    const ping = comments.filter((c) => mentions(c.body, me)).pop();
    if (ping) waiting.push({ issue, who: ping.author.displayName, text: clip(adfText(ping.body).replace(/\s+/g, ' ').trim(), 140) });

    const status = histories.flatMap((h) => h.items.filter((i) => i.field === 'status' && i.fromString !== i.toString).map((i) => ({ h, i }))).pop();
    if (status) {
      const author = status.h.author?.displayName || '—';
      byAuthor.set(author, (byAuthor.get(author) || 0) + 1);
      moved.push({ issue, author, to: status.i.toString });
    }

    const toMe = histories.some((h) => h.items.some((i) => i.field === 'assignee' && i.to === me));
    const createdOnMe = fresh(f.created) && f.assignee?.accountId === me;
    if (toMe || createdOnMe) assigned.push({ issue });
  }

  const bulk = [...byAuthor].filter(([, n]) => n >= cfg.bulkThreshold).map(([a]) => a);
  const shownMoved = moved.filter((m) => !bulk.includes(m.author));
  const bulkNote = bulk.map((a) => `${a} массово перевёл ${byAuthor.get(a)} задач — в сводку не включены`);

  const lines = [];
  const section = (title, rows) => { if (rows.length) lines.push('', `*${title}*`, ...rows); };
  section('Ждёт твоего ответа', waiting.map((w) => `• ${link(baseUrl, w.issue)} ${w.issue.fields.summary} — ${w.who}: «${w.text}»`));
  section('Изменился статус', shownMoved.map((m) => `• ${link(baseUrl, m.issue)} ${m.issue.fields.summary} → ${m.to}`));
  section('Новое на тебе', assigned.map((a) => `• ${link(baseUrl, a.issue)} ${a.issue.fields.summary}`));
  section(`Застряло (${cfg.staleDays}+ дней без движения)`, stale.slice(0, cfg.staleMax).map((s) =>
    `• ${link(baseUrl, s)} ${s.fields.summary} — ${Math.floor((now - Date.parse(s.fields.updated)) / DAY)} дн`));
  if (bulkNote.length) lines.push('', ...bulkNote.map((b) => `_${b}_`));

  const head = monday ? 'Доброе утро! Jira за выходные (пт–пн):' : 'Доброе утро! Jira за сутки:';
  const nothing = !waiting.length && !shownMoved.length && !assigned.length;
  if (nothing && !stale.length) return 'Доброе утро! В Jira за сутки по твоим задачам ничего важного.';
  return (nothing ? 'Доброе утро! В Jira за сутки по твоим задачам ничего нового.' : head) + '\n' + lines.join('\n');
}

async function main() {
  const config = JSON.parse(await readFile(resolve(root, 'config.json'), 'utf8'));
  const cfg = { timezone: config.timezone, ...config.morning };
  const id = cfg.accountId;
  const jira = makeJira({ baseUrl: config.jira.baseUrl, email: process.env.JIRA_EMAIL, token: process.env.JIRA_API_TOKEN });
  const now = new Date();
  const days = weekday(now, cfg.timezone) === 1 ? 3 : 1;

  const recent = await jira.issues(
    `(assignee = ${id} OR reporter = ${id} OR watcher = ${id}) AND updated >= "-${days}d" ORDER BY updated DESC`,
    ['summary', 'status', 'assignee', 'created', 'comment'], { expand: 'changelog' });
  const excluded = cfg.excludeProjects?.length ? ` AND project not in (${cfg.excludeProjects.map((p) => `"${p}"`).join(',')})` : '';
  const stale = await jira.issues(
    `assignee = ${id} AND statusCategory = "In Progress" AND updated <= "-${cfg.staleDays}d"${excluded} ORDER BY updated ASC`,
    ['summary', 'updated']);
  log(`recent=${recent.length} stale=${stale.length}`);

  const text = buildMorning(cfg, config.jira.baseUrl, recent, stale, now);
  await mkdir(resolve(root, 'out'), { recursive: true });
  await writeFile(resolve(root, 'out', 'morning.txt'), text);
  if (DRY) { log('dry run: not posting. Message would be:\n' + text); return; }

  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new Error('SLACK_BOT_TOKEN is not set');
  const channelId = process.env.MORNING_CHANNEL_ID || cfg.channelId;
  await postMessage({ token, channelId, text });
  log('posted to', channelId);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
